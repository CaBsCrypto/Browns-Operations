// @vitest-environment node
import {PGlite} from '@electric-sql/pglite'
import {beforeAll,afterAll,describe,expect,it} from 'vitest'
import {readFileSync} from 'node:fs'
import {createAuditHandler} from '../../lib/server/audit-reader'
import type {ApiDependencies} from '../../lib/server/core-api'
import {withTenantTransaction} from '../../lib/server/tenant-transaction'
let db:PGlite,pool:ApiDependencies['pool']
const now=()=>new Date('2026-12-23T06:00Z')
const session=(subject='owner-a',org='a')=>({subject,activeOrganizationId:org,expiresAt:'2026-12-23T10:00Z',revoked:false})
const deps=(subject='owner-a',org='a'):ApiDependencies=>({sessions:{readVerifiedSession:async()=>session(subject,org)},pool,now})
const request=(query='')=>new Request('https://qa.invalid/audit'+query)
beforeAll(async()=>{
 db=new PGlite()
 for(const file of ['001_core.sql','002_member_invitation.sql','003_audit_pagination.sql'])await db.exec(readFileSync('db/migrations/'+file,'utf8'))
 await db.exec(`CREATE ROLE audit_qa NOLOGIN NOSUPERUSER NOBYPASSRLS;
 GRANT USAGE ON SCHEMA operations_core TO audit_qa;
 GRANT SELECT,UPDATE ON operations_core.organization,operations_core.site,operations_core.membership,operations_core.membership_site TO audit_qa;
 GRANT SELECT,INSERT ON operations_core.audit_event TO audit_qa;
 INSERT INTO operations_core.organization(id,name) VALUES('a','A'),('b','B');
 INSERT INTO operations_core.membership(organization_id,id,subject,role,organization_wide)
 VALUES('a','oa','owner-a','owner',true),('a','e','employee-a','employee',false),('b','ob','owner-b','owner',true);
 INSERT INTO operations_core.audit_event(organization_id,id,actor_subject,action,resource_type,resource_id,outcome,occurred_at,correlation_id)
 VALUES('a','e3','owner-a','members:manage','membership','m','allowed','2026-12-23T06:00:00.123456Z','c3'),
 ('a','e2','owner-a','members:manage','membership','m','denied','2026-12-23T06:00:00.123456Z','c2'),
 ('a','e1','owner-a','sites:manage','site','s','allowed','2026-12-23T06:00:00.123455Z','c1'),
 ('b','secret','owner-b','sites:manage','site','secret','allowed','2026-12-23T06:00:00.123457Z','cb');
 SET ROLE audit_qa;`)
 pool={connect:async()=>({query:<T>(q:string,p?:readonly unknown[])=>db.query<T>(q,p?[...p]:undefined),release:async()=>{}})}
},30000)
afterAll(async()=>db?.close())
describe('audit query page boundary',()=>{
 it('paginates exact microseconds and tied timestamps without duplicates or omissions',async()=>{
  const h=createAuditHandler(deps())
  const ids:string[]=[];let cursor:string|null=null
  for(let i=0;i<3;i++){
   const response=await h(request('?limit=1'+(cursor?'&cursor='+cursor:'')))
   expect(response.status).toBe(200);expect(response.headers.get('cache-control')).toBe('no-store')
   const {data}=await response.json();ids.push(data.events[0].id);cursor=data.nextCursor
  }
  expect(ids).toEqual(['e3','e2','e1']);expect(cursor).toBeNull()
 })
 it('applies action, outcome, resource and date filters',async()=>{
  const h=createAuditHandler(deps())
  const response=await h(request('?action=members%3Amanage&outcome=denied&resourceType=membership&from=2026-12-23T06%3A00%3A00Z&to=2026-12-23T06%3A01%3A00Z'))
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({data:{events:[{id:'e2',actorSubject:'owner-a',action:'members:manage',resourceType:'membership',resourceId:'m',outcome:'denied',occurredAt:'2026-12-23T06:00:00.123456Z',correlationId:'c2'}],nextCursor:null}})
 })
 it('accepts half-open sub-millisecond date windows',async()=>{
  const res=await createAuditHandler(deps())(request('?from=2026-12-23T06%3A00%3A00.123455Z&to=2026-12-23T06%3A00%3A00.123456Z'))
  expect(res.status).toBe(200)
  expect((await res.json()).data.events.map((x:{id:string})=>x.id)).toEqual(['e1'])
 })
 it('enforces tenant scope and role regardless of request cursor',async()=>{
  const b=await createAuditHandler(deps('owner-b','b'))(request())
  expect((await b.json()).data.events.map((x:{id:string})=>x.id)).toEqual(['secret'])
  expect((await createAuditHandler(deps('employee-a'))(request())).status).toBe(403)
  expect((await createAuditHandler(deps())(request('?organizationId=b'))).status).toBe(400)
 })
 it('rejects malformed filters, cursor, and duplicate selectors',async()=>{
  const h=createAuditHandler(deps())
  for(const q of ['?limit=0','?limit=101','?limit=1&limit=2','?action=bogus','?from=today','?from=2026-02-30T00%3A00%3A00Z','?outcome=other','?cursor=bad','?resourceType=%27'])expect((await h(request(q))).status).toBe(400)
 })
 it('runtime cannot mutate or remove original audit rows',async()=>{
  await expect(withTenantTransaction(pool,session(),sql=>sql.query("UPDATE operations_core.audit_event SET outcome='denied' WHERE id='e3'"),now)).rejects.toThrow()
  await expect(withTenantTransaction(pool,session(),sql=>sql.query("DELETE FROM operations_core.audit_event WHERE id='e3'"),now)).rejects.toThrow()
 })
})
