// @vitest-environment node
import { PGlite } from '@electric-sql/pglite'
import { beforeAll,afterAll,describe,it,expect,vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { createOrganizationAdminHandlers,type OrganizationAdminDependencies } from '../../lib/server/organization-admin'
import type { VerifiedSession } from '../../lib/server/session-context'
import { withTenantTransaction } from '../../lib/server/tenant-transaction'

let db:PGlite
const now=()=>new Date('2026-12-23T06:00:00Z')
const session=(org:string,subject:string):VerifiedSession=>({subject,activeOrganizationId:org,expiresAt:'2026-12-23T10:00:00Z',revoked:false})
const a=session('a','owner-a'),b=session('b','owner-b'),employee=session('a','employee-a')
const request=(method:string,body?:unknown,path='',origin='https://qa.invalid')=>new Request('https://qa.invalid/core'+path,{
 method,headers:{'origin':origin,'content-type':'application/json','x-role':'owner'},
 ...(body===undefined?{}:{body:JSON.stringify(body)})
})
let pool:OrganizationAdminDependencies['pool']
const deps=(s:VerifiedSession,allow=false):OrganizationAdminDependencies=>({
 sessions:{readVerifiedSession:async()=>s},pool,now,allowedOrigin:'https://qa.invalid',
 provisioning:{allowsInitialOrganization:async()=>allow},
})
beforeAll(async()=>{
 db=new PGlite();await db.exec(readFileSync('db/migrations/001_core.sql','utf8'))
 await db.exec(`CREATE ROLE admin_qa NOLOGIN NOSUPERUSER NOBYPASSRLS;
 GRANT USAGE ON SCHEMA operations_core TO admin_qa;
 GRANT SELECT,INSERT,UPDATE ON operations_core.organization,operations_core.site,operations_core.membership,operations_core.membership_site TO admin_qa;
 GRANT SELECT,INSERT ON operations_core.audit_event TO admin_qa;
 INSERT INTO operations_core.organization(id,name) VALUES('a','A'),('b','B');
 INSERT INTO operations_core.site(organization_id,id,name) VALUES('a','sa','Site A'),('b','sb','Site B');
 INSERT INTO operations_core.membership(organization_id,id,subject,role,organization_wide)
 VALUES('a','m1','owner-a','owner',true),('b','m2','owner-b','owner',true),('a','m3','employee-a','employee',false);
 SET ROLE admin_qa;`)
 pool={connect:async()=>({query:<T>(q:string,p?:readonly unknown[])=>db.query<T>(q,p?[...p]:undefined),release:async()=>{}})}
},30000)
afterAll(async()=>db?.close())
describe('organization administration with isolated PostgreSQL',()=>{
 it('lists only session tenant and its sites',async()=>{
  const response=await createOrganizationAdminHandlers(deps(a)).organization(request('GET'))
  expect(response.status).toBe(200);expect(await response.json()).toMatchObject({data:{organization:{id:'a',name:'A'},sites:[{id:'sa'}]}})
 })
 it('prevents employee from managing organizations and sites',async()=>{
  const h=createOrganizationAdminHandlers(deps(employee))
  expect((await h.organization(request('PATCH',{name:'Disallowed'}))).status).toBe(403)
  expect((await h.sites(request('POST',{name:'Disallowed',timezone:'UTC'}))).status).toBe(403)
 })
 it('rejects foreign origins and caller-supplied organization or role',async()=>{
  const h=createOrganizationAdminHandlers(deps(a))
  expect((await h.organization(request('PATCH',{name:'X'},'','https://other.invalid'))).status).toBe(403)
  expect((await h.organization(request('PATCH',{name:'X',organizationId:'b'}))).status).toBe(400)
  expect((await h.sites(request('POST',{name:'X',timezone:'UTC',role:'owner'}))).status).toBe(400)
 })
 it('updates organization and appends audit without touching other tenant',async()=>{
  const res=await createOrganizationAdminHandlers(deps(a)).organization(request('PATCH',{name:'Updated A'}))
  expect(res.status).toBe(200)
  expect(await res.json()).toMatchObject({data:{id:'a',name:'Updated A'}})
  expect(await (await createOrganizationAdminHandlers(deps(b)).organization(request('GET'))).json()).toMatchObject({data:{organization:{id:'b',name:'B'}}})
  const audit=await withTenantTransaction(pool,a,sql=>sql.query("SELECT actor_subject,action,resource_id FROM operations_core.audit_event"),now)
  expect(audit.rows).toContainEqual({actor_subject:'owner-a',action:'organization:configure',resource_id:'a'})
 })
 it('adds site, edits it, validates timezone and hides foreign site',async()=>{
  const h=createOrganizationAdminHandlers(deps(a))
  expect((await h.sites(request('POST',{name:'X',timezone:'not/a/timezone'}))).status).toBe(400)
  const created=await h.sites(request('POST',{name:'New Site',timezone:'America/Santiago'}))
  expect(created.status).toBe(201);const {data}=await created.json()
  const updated=await h.sites(request('PATCH',{name:'Renamed',timezone:'UTC',active:false},'?id='+data.id))
  expect(updated.status).toBe(200);expect(await updated.json()).toMatchObject({data:{id:data.id,name:'Renamed',active:false}})
  for(const id of ['sb','missing'])expect((await h.sites(request('PATCH',{name:'No',timezone:'UTC',active:true},'?id='+id))).status).toBe(404)
  expect(await (await createOrganizationAdminHandlers(deps(b)).organization(request('GET'))).json()).toMatchObject({data:{sites:[{id:'sb',name:'Site B'}]}})
 })
 it('requires independent onboarding authorization and rejects tenant input',async()=>{
  const pending=session('c','owner-c')
  const body={name:'C',siteName:'First',timezone:'UTC'}
  const d=deps(pending);const connect=vi.fn(pool.connect)
  expect((await createOrganizationAdminHandlers({...d,pool:{connect}}).provision(request('POST',body))).status).toBe(403)
  expect(connect).not.toHaveBeenCalled()
  expect((await createOrganizationAdminHandlers(deps(pending,true)).provision(request('POST',{...body,organizationId:'b'}))).status).toBe(400)
 })
 it('rolls back onboarding if the audit append fails, leaving no orphan tenant',async()=>{
  const pending=session('failed-org','failed-owner')
  const d=deps(pending,true)
  const brokenPool={connect:async()=>{
    const connection=await pool.connect()
    return {...connection,query:async <T>(sql:string,params?:readonly unknown[])=>{
      if(sql.includes('INSERT INTO operations_core.audit_event'))throw new Error('synthetic audit failure')
      return connection.query<T>(sql,params)
    }}
  }}
  const response=await createOrganizationAdminHandlers({...d,pool:brokenPool}).provision(request('POST',{name:'Fail',siteName:'First',timezone:'UTC'}))
  expect(response.status).toBe(503)
  const check=await withTenantTransaction(pool,pending,async sql=>({
    org:(await sql.query('SELECT id FROM operations_core.organization')).rows,
    membership:(await sql.query('SELECT id FROM operations_core.membership')).rows,
    sites:(await sql.query('SELECT id FROM operations_core.site')).rows,
  }),now)
  expect(check).toEqual({org:[],membership:[],sites:[]})
 })
 it('creates only the prebound tenant with owner and first site atomically; rejects replay',async()=>{
  const pending=session('c','owner-c')
  const h=createOrganizationAdminHandlers(deps(pending,true))
  const body={name:'C',siteName:'First',timezone:'UTC'}
  const res=await h.provision(request('POST',body))
  expect(res.status).toBe(201);expect(await res.json()).toMatchObject({data:{organization:{id:'c',name:'C'}}})
  const org=await h.organization(request('GET'));expect(org.status).toBe(200)
  expect(await org.json()).toMatchObject({data:{organization:{id:'c'},sites:[{name:'First'}]}})
  expect((await h.provision(request('POST',body))).status).toBe(409)
  expect((await createOrganizationAdminHandlers(deps(a,true)).provision(request('POST',body))).status).toBe(409)
  expect(await (await createOrganizationAdminHandlers(deps(a)).organization(request('GET'))).json()).toMatchObject({data:{organization:{name:'Updated A'}}})
 })
})
