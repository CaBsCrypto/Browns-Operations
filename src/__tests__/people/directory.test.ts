// @vitest-environment node
import {PGlite} from '@electric-sql/pglite'
import {beforeAll,afterAll,describe,it,expect} from 'vitest'
import {readFileSync} from 'node:fs'
import {createPeopleDirectoryHandler} from '../../lib/server/people-directory'
import type {ApiDependencies} from '../../lib/server/core-api'
import {withTenantTransaction} from '../../lib/server/tenant-transaction'
let db:PGlite,pool:ApiDependencies['pool']
const now=()=>new Date('2026-12-23T06:00Z')
const session=(subject:string,org='a')=>({subject,activeOrganizationId:org,expiresAt:'2026-12-23T10:00Z',revoked:false})
const handler=(subject='hr-a',org='a')=>createPeopleDirectoryHandler({sessions:{readVerifiedSession:async()=>session(subject,org)},pool,now,allowedOrigin:'https://qa.invalid'})
const req=(method:string,site='sa',body?:unknown,id?:string,origin='https://qa.invalid')=>new Request('https://qa.invalid/people?siteId='+site+(id?'&id='+id:''),{method,headers:{origin,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})})
const body=(code:string,membershipId:string|null=null)=>({code,displayName:'Fictional Person '+code,membershipId})
beforeAll(async()=>{
 db=new PGlite()
 for(const file of ['001_core.sql','002_member_invitation.sql','003_audit_pagination.sql','004_people_directory.sql'])await db.exec(readFileSync('db/migrations/'+file,'utf8'))
 await db.exec(`CREATE ROLE people_qa NOLOGIN NOSUPERUSER NOBYPASSRLS;
 GRANT USAGE ON SCHEMA operations_core TO people_qa;
 GRANT SELECT,UPDATE ON operations_core.organization,operations_core.site,operations_core.membership,operations_core.membership_site TO people_qa;
 GRANT SELECT,INSERT,UPDATE ON operations_core.employee TO people_qa;
 GRANT SELECT,INSERT ON operations_core.audit_event TO people_qa;
 INSERT INTO operations_core.organization(id,name) VALUES('a','A'),('b','B');
 INSERT INTO operations_core.site(organization_id,id,name) VALUES('a','sa','A1'),('a','sa2','A2'),('b','sb','B1');
 INSERT INTO operations_core.membership(organization_id,id,subject,role,organization_wide) VALUES
 ('a','ha','hr-a','hr',true),('b','hb','hr-b','hr',true),('a','ma','manager-a','manager',false),
 ('a','sa','scoped-hr','hr',false),('a','ea','employee-a','employee',false),('b','eb','employee-b','employee',false),('a','sales','sales-a','sales',true);
 INSERT INTO operations_core.membership_site(organization_id,membership_id,site_id) VALUES('a','ma','sa'),('a','sa','sa'),('a','ea','sa'),('b','eb','sb');
 SET ROLE people_qa;`)
 pool={connect:async()=>({query:<T>(q:string,p?:readonly unknown[])=>db.query<T>(q,p?[...p]:undefined),release:async()=>{}})}
},30000)
afterAll(async()=>db?.close())
describe('minimal employee directory',()=>{
 it('HR creates a site-linked record and directory reveals only allowed fields',async()=>{
  const res=await handler()(req('POST','sa',body('P1','ea')))
  expect(res.status).toBe(201);const {data}=await res.json()
  expect(data).toMatchObject({code:'P1',siteId:'sa',active:true})
  expect(Object.keys(data).sort()).toEqual(['active','code','displayName','id','siteId'])
  const read=await handler('manager-a')(req('GET'))
  expect(await read.json()).toEqual({data:{employees:[data]}})
  expect((await handler('manager-a')(req('POST','sa',body('P2')))).status).toBe(404)
 })
 it('denies unassigned HR site and salesperson directory',async()=>{
  expect((await handler('scoped-hr')(req('POST','sa2',body('P2')))).status).toBe(404)
  expect((await handler('sales-a')(req('GET'))).status).toBe(404)
 })
 it('prevents linking another tenant or out-of-site membership and unexpected fields',async()=>{
  expect((await handler()(req('POST','sa',body('P3','eb')))).status).toBe(404)
  expect((await handler()(req('POST','sa2',body('P3','ea')))).status).toBe(404)
  expect((await handler()(req('POST','sa',{...body('P3'),salary:1000000}))).status).toBe(400)
  expect((await handler()(req('POST','sa',body('P3'),undefined,'https://other.invalid'))).status).toBe(403)
 })
 it('allows same employee code in separate tenants but blocks duplicates within tenant',async()=>{
  expect((await handler()(req('POST','sa2',body('P1')))).status).toBe(409)
  const foreign=await handler('hr-b','b')(req('POST','sb',body('P1','eb')))
  expect(foreign.status).toBe(201);const {data}=await foreign.json()
  expect((await handler()(req('PATCH','sa',{active:false},data.id))).status).toBe(404)
  expect(await (await handler('hr-b','b')(req('GET','sb'))).json()).toMatchObject({data:{employees:[{id:data.id,active:true}]}})
 })
 it('deactivates without deleting original record, hides from directory and preserves audit',async()=>{
  const res=await handler()(req('POST','sa',body('P4')))
  const {data}=await res.json()
  expect((await handler()(req('PATCH','sa',{active:false},data.id))).status).toBe(200)
  expect((await handler()(req('PATCH','sa',{active:true},data.id))).status).toBe(400)
  expect((await (await handler()(req('GET'))).json()).data.employees.map((x:{id:string})=>x.id)).not.toContain(data.id)
  const evidence=await withTenantTransaction(pool,session('hr-a'),async sql=>({
   employee:(await sql.query('SELECT active,deactivated_at FROM operations_core.employee WHERE id=$1',[data.id])).rows,
   audit:(await sql.query('SELECT action FROM operations_core.audit_event WHERE resource_id=$1',[data.id])).rows,
  }),now)
  expect(evidence.employee).toEqual([{active:false,deactivated_at:expect.any(Date)}])
  expect(evidence.audit).toHaveLength(2)
 })
})
