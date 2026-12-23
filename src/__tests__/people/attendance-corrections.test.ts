// @vitest-environment node
import {PGlite} from '@electric-sql/pglite'
import {beforeAll,afterAll,describe,it,expect} from 'vitest'
import {readFileSync,readdirSync} from 'node:fs'
import type {ApiDependencies} from '../../lib/server/core-api'
import {createCorrectionHandler} from '../../lib/server/attendance-corrections'
import {withTenantTransaction} from '../../lib/server/tenant-transaction'
let db:PGlite,pool:ApiDependencies['pool']
const now=()=>new Date('2026-12-23T15:00Z')
const session=(subject:string,org='a')=>({subject,activeOrganizationId:org,expiresAt:'2026-12-24T00:00Z',revoked:false})
const h=(subject:string,org='a')=>createCorrectionHandler({sessions:{readVerifiedSession:async()=>session(subject,org)},pool,now,allowedOrigin:'https://qa.invalid'})
const req=(method:string,mode:string,eventOrId:string,body?:unknown,site='sa',origin='https://qa.invalid')=>new Request('https://qa.invalid/corrections?mode='+mode+'&siteId='+site+'&'+(method==='PATCH'?'id':'eventId')+'='+eventOrId,{method,headers:{origin,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})})
const proposal={proposedAt:'2026-12-23T05:59:00Z',reason:'Hora declarada diferente, solicitar revisión'}
const approve={decision:'approved',reason:'Revisión de evidencia documentada'}
let approvedId:string
beforeAll(async()=>{
 db=new PGlite()
 for(const name of readdirSync('db/migrations').filter(x=>x.endsWith('.sql')).sort())await db.exec(readFileSync('db/migrations/'+name,'utf8'))
 await db.exec(`CREATE ROLE correction_qa NOLOGIN NOSUPERUSER NOBYPASSRLS;
 GRANT USAGE ON SCHEMA operations_core TO correction_qa;
 GRANT SELECT,UPDATE ON operations_core.organization,operations_core.site,operations_core.membership,operations_core.membership_site,operations_core.employee TO correction_qa;
 GRANT SELECT ON operations_core.attendance_event TO correction_qa;
 GRANT SELECT,INSERT ON operations_core.attendance_correction_request,operations_core.attendance_correction_decision,operations_core.audit_event TO correction_qa;
 INSERT INTO operations_core.organization(id,name) VALUES('a','A'),('b','B');
 INSERT INTO operations_core.site(organization_id,id,name) VALUES('a','sa','A'),('b','sb','B');
 INSERT INTO operations_core.membership(organization_id,id,subject,role,organization_wide) VALUES('a','ma','person-a','employee',false),('a','ma2','person-a2','employee',false),('a','ha','hr-a','hr',true),('a','ha2','hr-a2','hr',true),('b','hb','hr-b','hr',true);
 INSERT INTO operations_core.membership_site(organization_id,membership_id,site_id) VALUES('a','ma','sa'),('a','ma2','sa');
 INSERT INTO operations_core.employee(organization_id,id,site_id,employee_code,display_name,membership_id) VALUES('a','ea','sa','1','Synthetic A','ma'),('a','ea2','sa','2','Synthetic A2','ma2'),('b','eb','sb','1','Synthetic B',NULL);
 INSERT INTO operations_core.attendance_event(organization_id,id,employee_id,site_id,sequence,action,source,received_at,actor_subject) VALUES
 ('a','event-a','ea','sa',1,'in','session','2026-12-23T06:00:00Z','person-a'),
 ('a','event-a2','ea2','sa',1,'in','session','2026-12-23T06:00:00Z','person-a2'),
 ('b','event-b','eb','sb',1,'in','session','2026-12-23T06:00:00Z','person-b');
 SET ROLE correction_qa;`)
 pool={connect:async()=>({query:<T>(q:string,p?:readonly unknown[])=>db.query<T>(q,p?[...p]:undefined),release:async()=>{}})}
},30000)
afterAll(async()=>db?.close())
describe('attendance correction request and independent approval',()=>{
 it('employee requests, HR approves, original timestamp remains intact',async()=>{
  const requested=await h('person-a')(req('POST','self','event-a',proposal));expect(requested.status).toBe(201)
  const {data}=await requested.json();approvedId=data.id;expect(data).toMatchObject({status:'pending',eventId:'event-a',proposedAt:'2026-12-23T05:59:00.000Z'})
  expect((await h('person-a')(req('POST','self','event-a',proposal))).status).toBe(409)
  expect((await h('person-a')(req('PATCH','review',data.id,approve))).status).toBe(404)
  const decision=await h('hr-a')(req('PATCH','review',data.id,approve));expect(decision.status).toBe(200)
  expect((await decision.json()).data).toMatchObject({status:'approved',decision:{decidedBy:'hr-a'}})
  expect((await h('hr-a2')(req('PATCH','review',data.id,approve))).status).toBe(409)
  const own=await h('person-a')(req('GET','self','event-a'));expect((await own.json()).data.requests[0].status).toBe('approved')
  const evidence=await withTenantTransaction(pool,session('person-a'),async sql=>({
   original:(await sql.query("SELECT received_at,action FROM operations_core.attendance_event WHERE id='event-a'")).rows,
   audits:(await sql.query('SELECT resource_type FROM operations_core.audit_event WHERE resource_id=$1',[data.id])).rows,
  }),now)
  expect(evidence.original).toEqual([{received_at:new Date('2026-12-23T06:00:00Z'),action:'in'}])
  expect(evidence.audits).toHaveLength(2)
 })
 it('HR requester cannot approve their own proposal; second HR can reject, enabling a new request',async()=>{
  const response=await h('hr-a')(req('POST','review','event-a2',proposal));expect(response.status).toBe(201)
  const {data}=await response.json()
  expect((await h('hr-a')(req('PATCH','review',data.id,approve))).status).toBe(403)
  expect((await h('hr-a2')(req('PATCH','review',data.id,{decision:'rejected',reason:'Falta evidencia suficiente'}))).status).toBe(200)
  expect((await h('person-a2')(req('POST','self','event-a2',proposal))).status).toBe(201)
 })
 it('enforces scope and validates input, including reason and explicit timestamps',async()=>{
  expect((await h('person-a2')(req('GET','self','event-a'))).status).toBe(404)
  expect((await h('hr-b','b')(req('GET','review','event-a',undefined,'sb'))).status).toBe(404)
  expect((await h('hr-a')(req('POST','review','event-b',proposal))).status).toBe(404)
  for(const bad of [{...proposal,reason:'x'},{...proposal,proposedAt:'tomorrow'},{...proposal,proposedAt:'2026-12-24T00:00:00Z'},{...proposal,approved:true}])expect((await h('person-a')(req('POST','self','event-a',bad))).status).toBe(400)
  expect((await h('person-a')(req('POST','self','event-a',proposal,'sa','https://wrong.invalid'))).status).toBe(403)
 })
 it('preserves immutable requests/decisions and prevents second approved proposal',async()=>{
  expect((await h('person-a')(req('POST','self','event-a',proposal))).status).toBe(409)
  await expect(withTenantTransaction(pool,session('hr-a'),sql=>sql.query('UPDATE operations_core.attendance_correction_request SET reason=$1 WHERE id=$2',['modified',approvedId]),now)).rejects.toThrow()
  await expect(withTenantTransaction(pool,session('hr-a'),sql=>sql.query('DELETE FROM operations_core.attendance_correction_decision WHERE request_id=$1',[approvedId]),now)).rejects.toThrow()
 })
})
