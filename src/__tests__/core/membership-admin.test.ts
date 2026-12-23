// @vitest-environment node
import {PGlite} from '@electric-sql/pglite'
import {beforeAll,afterAll,describe,expect,it,vi} from 'vitest'
import {readFileSync} from 'node:fs'
import {createMemberHandlers,type MemberDependencies} from '../../lib/server/membership-admin'
import {createContextHandler} from '../../lib/server/core-api'
import type {VerifiedSession} from '../../lib/server/session-context'
import {withTenantTransaction} from '../../lib/server/tenant-transaction'

let db:PGlite,pool:MemberDependencies['pool']
const now=()=>new Date('2026-12-23T06:00Z')
const session=(subject:string,org='a'):VerifiedSession=>({subject,activeOrganizationId:org,expiresAt:'2026-12-23T09:00Z',revoked:false})
const deps=(s:VerifiedSession):MemberDependencies=>({sessions:{readVerifiedSession:async()=>s},pool,now,allowedOrigin:'https://qa.invalid',directory:{resolveSubject:async ref=>ref==='unknown'?null:'person-'+ref}})
const request=(method:string,body:unknown,path='',origin='https://qa.invalid')=>new Request('https://qa.invalid/members'+path,{method,headers:{origin,'content-type':'application/json','x-role':'owner'},body:JSON.stringify(body)})
const invite=(ref:string,role='employee',sites=['s1'],wide=false)=>({inviteeRef:ref,role,siteIds:sites,organizationWide:wide,expiresAt:null})
const owner=()=>createMemberHandlers(deps(session('owner-a')))
beforeAll(async()=>{
 db=new PGlite()
 for(const file of ['001_core.sql','002_member_invitation.sql'])await db.exec(readFileSync('db/migrations/'+file,'utf8'))
 await db.exec(`CREATE ROLE member_qa NOLOGIN NOSUPERUSER NOBYPASSRLS;
 GRANT USAGE ON SCHEMA operations_core TO member_qa;
 GRANT SELECT,INSERT,UPDATE ON operations_core.organization,operations_core.site,operations_core.membership,operations_core.membership_invitation TO member_qa;
 GRANT SELECT,INSERT,UPDATE,DELETE ON operations_core.membership_site TO member_qa;
 GRANT SELECT,INSERT ON operations_core.audit_event TO member_qa;
 INSERT INTO operations_core.organization(id,name) VALUES('a','A'),('b','B');
 INSERT INTO operations_core.site(organization_id,id,name) VALUES('a','s1','A1'),('a','s2','A2'),('b','s3','B1');
 INSERT INTO operations_core.membership(organization_id,id,subject,role,organization_wide) VALUES('a','owner','owner-a','owner',true),('a','admin','admin-a','admin',true),('b','owner','owner-b','owner',true);
 SET ROLE member_qa;`)
 pool={connect:async()=>({query:<T>(q:string,params?:readonly unknown[])=>db.query<T>(q,params?[...params]:undefined),release:async()=>{}})}
},30000)
afterAll(async()=>db?.close())
describe('membership management with tenant database and synthetic identity authority',()=>{
 it('owner invites a verified subject; pending member has no access until acceptance',async()=>{
  const res=await owner().invite(request('POST',invite('one')))
  expect(res.status).toBe(201);const {data}=await res.json()
  expect(data.active).toBe(false)
  expect((await createContextHandler(deps(session('person-one')))(new Request('https://qa.invalid/core'))).status).toBe(403)
  for(const wrong of [session('person-other'),session('person-one','b')]){
    expect((await createMemberHandlers(deps(wrong)).accept(request('POST',{invitationId:data.invitationId}))).status).toBe(404)
  }
  const accepted=await createMemberHandlers(deps(session('person-one'))).accept(request('POST',{invitationId:data.invitationId}))
  expect(accepted.status).toBe(200)
  expect((await createMemberHandlers(deps(session('person-one'))).accept(request('POST',{invitationId:data.invitationId}))).status).toBe(404)
  expect((await createContextHandler(deps(session('person-one')))(new Request('https://qa.invalid/core?siteId=s1'))).status).toBe(200)
  expect((await createContextHandler(deps(session('person-one')))(new Request('https://qa.invalid/core?siteId=s2'))).status).toBe(404)
  const change=await owner().change(request('PATCH',{role:'sales',siteIds:['s2'],organizationWide:false,expiresAt:null},'?id='+data.id))
  expect(change.status).toBe(200)
  expect((await createContextHandler(deps(session('person-one')))(new Request('https://qa.invalid/core?siteId=s1'))).status).toBe(404)
  expect((await owner().change(request('PATCH',{revoke:true},'?id='+data.id))).status).toBe(200)
  expect((await createContextHandler(deps(session('person-one')))(new Request('https://qa.invalid/core'))).status).toBe(403)
  const audit=await withTenantTransaction(pool,session('owner-a'),sql=>sql.query<{actor_subject:string}>('SELECT actor_subject FROM operations_core.audit_event WHERE resource_id=$1',[data.id]),now)
  expect(audit.rows).toHaveLength(4)
 })
 it('rejects malformed grants, self-escalation and owner changes',async()=>{
  const h=owner()
  for(const body of [invite('new','owner',[],true),invite('new','support'),invite('new','employee',['s1','s1']),{...invite('new'),role:'bad'}])expect((await h.invite(request('POST',body))).status).toBe(400)
  expect((await h.change(request('PATCH',{revoke:true},'?id=owner'))).status).toBe(403)
  const admin=createMemberHandlers(deps(session('admin-a')))
  expect((await admin.invite(request('POST',invite('new','admin',[],true)))).status).toBe(403)
  expect((await admin.change(request('PATCH',{revoke:true},'?id=owner'))).status).toBe(403)
  expect((await admin.change(request('PATCH',{revoke:true},'?id=admin'))).status).toBe(403)
 })
 it('rejects unverified invitees, foreign sites and cross-origin requests',async()=>{
  const h=owner()
  expect((await h.invite(request('POST',invite('unknown')))).status).toBe(404)
  expect((await h.invite(request('POST',invite('foreign','employee',['s3'])))).status).toBe(404)
  expect((await h.invite(request('POST',invite('wrongorigin'),'','https://bad.invalid'))).status).toBe(403)
  const check=await withTenantTransaction(pool,session('owner-a'),sql=>sql.query("SELECT id FROM operations_core.membership WHERE subject='person-foreign'"),now)
  expect(check.rows).toEqual([])
 })
 it('cannot accept revoked invitation; duplicate invitation conflicts',async()=>{
  const res=await owner().invite(request('POST',invite('two'))),{data}=await res.json()
  expect(res.status).toBe(201)
  expect((await owner().invite(request('POST',invite('two')))).status).toBe(409)
  expect((await owner().change(request('PATCH',{revoke:true},'?id='+data.id))).status).toBe(200)
  expect((await createMemberHandlers(deps(session('person-two'))).accept(request('POST',{invitationId:data.invitationId}))).status).toBe(404)
 })
 it('cannot alter another tenant membership',async()=>{
  const result=await createMemberHandlers(deps(session('owner-b','b'))).invite(request('POST',invite('buser','employee',['s3'])))
  expect(result.status).toBe(201)
  const {data}=await result.json()
  expect((await owner().change(request('PATCH',{revoke:true},'?id='+data.id))).status).toBe(404)
  expect((await createMemberHandlers(deps(session('person-buser','b'))).accept(request('POST',{invitationId:data.invitationId}))).status).toBe(200)
 })
 it('rejects expired invitation and calls no external directory during acceptance',async()=>{
  const res=await owner().invite(request('POST',invite('three'))),{data}=await res.json()
  const s={...session('person-three'),expiresAt:'2026-12-25T00:00Z'}
  const d=deps(s);d.now=()=>new Date('2026-12-24T07:00Z')
  const directory=vi.fn(d.directory.resolveSubject)
  expect((await createMemberHandlers({...d,directory:{resolveSubject:directory}}).accept(request('POST',{invitationId:data.invitationId}))).status).toBe(404)
  expect(directory).not.toHaveBeenCalled()
 })
})
