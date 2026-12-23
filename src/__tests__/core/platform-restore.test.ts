// @vitest-environment node
import {PGlite} from '@electric-sql/pglite'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {afterAll,beforeAll,describe,expect,it} from 'vitest'
import {OpaqueCookieSessionAuthority,SESSION_COOKIE} from '../../lib/server/opaque-session-authority'
import {createContextHandler} from '../../lib/server/core-api'
import {withTenantTransaction,type TenantPool} from '../../lib/server/tenant-transaction'
let source:PGlite,restored:PGlite,pool:TenantPool
const clock=()=>new Date('2026-12-23T06:00Z')
const session={subject:'qa-a',activeOrganizationId:'a',expiresAt:'2026-12-23T08:00Z',revoked:false}
const token=Buffer.alloc(32,11).toString('base64url') // deterministic isolated test token, never issued to a person
const hash=createHash('sha256').update(token,'ascii').digest('hex')
beforeAll(async()=>{
 source=new PGlite()
 for(const file of ['001_core.sql','002_member_invitation.sql','003_audit_pagination.sql'])await source.exec(readFileSync('db/migrations/'+file,'utf8'))
 await source.exec(`CREATE ROLE restore_qa NOLOGIN NOSUPERUSER NOBYPASSRLS;
 GRANT USAGE ON SCHEMA operations_core TO restore_qa;
 GRANT SELECT,UPDATE ON operations_core.organization,operations_core.site,operations_core.membership,operations_core.membership_site TO restore_qa;
 GRANT SELECT,INSERT ON operations_core.audit_event TO restore_qa;
 GRANT SELECT ON operations_core.membership_invitation TO restore_qa;
 INSERT INTO operations_core.organization(id,name) VALUES('a','Original A'),('b','Original B');
 INSERT INTO operations_core.site(organization_id,id,name) VALUES('a','sa','Site A'),('b','sb','Site B');
 INSERT INTO operations_core.membership(organization_id,id,subject,role,organization_wide) VALUES('a','ma','qa-a','owner',true),('b','mb','qa-b','owner',true);
 INSERT INTO operations_core.audit_event(organization_id,id,actor_subject,action,resource_type,resource_id,outcome,occurred_at,correlation_id)
 VALUES('a','audit-a','qa-a','sites:manage','site','sa','allowed','2026-12-23T05:00:00Z','c1');`)
 const archive=await source.dumpDataDir('gzip',true)
 // Mutate only the source synthetic fixture, then restore the earlier snapshot to a separate in-memory database.
 await source.exec("UPDATE operations_core.organization SET name='Changed after backup' WHERE id='a'")
 restored=new PGlite({loadDataDir:archive})
 await restored.waitReady
 await restored.exec('SET ROLE restore_qa')
 pool={connect:async()=>({query:<T>(q:string,p?:readonly unknown[])=>restored.query<T>(q,p?[...p]:undefined),release:async()=>{}})}
},30000)
afterAll(async()=>{await restored?.close();await source?.close()})
describe('platform recovery gate: synthetic data, embedded PostgreSQL snapshot',()=>{
 it('restores original data rather than post-snapshot changes',async()=>{
  const result=await withTenantTransaction(pool,session,sql=>sql.query('SELECT id,name FROM operations_core.organization'),clock)
  expect(result.rows).toEqual([{id:'a',name:'Original A'}])
  expect((await source.query("SELECT name FROM operations_core.organization WHERE id='a'")).rows).toEqual([{name:'Changed after backup'}])
 })
 it('restores RLS, original audit and restricted role permissions',async()=>{
  const rows=await withTenantTransaction(pool,session,async sql=>({
   sites:(await sql.query('SELECT id FROM operations_core.site')).rows,
   audit:(await sql.query('SELECT id FROM operations_core.audit_event')).rows,
  }),clock)
  expect(rows).toEqual({sites:[{id:'sa'}],audit:[{id:'audit-a'}]})
  expect((await restored.query('SELECT id FROM operations_core.site')).rows).toEqual([])
  await expect(withTenantTransaction(pool,session,sql=>sql.query("DELETE FROM operations_core.audit_event WHERE id='audit-a'"),clock)).rejects.toThrow()
 })
 it('runs real credential-adapter-to-handler-to-restored-db flow with synthetic store',async()=>{
  const authority=new OpaqueCookieSessionAuthority({findByDigest:async digest=>digest===hash?{...session,credentialDigest:hash}:null},clock)
  const handle=createContextHandler({sessions:authority,pool,now:clock})
  const good=await handle(new Request('https://qa.invalid/api/core/context?siteId=sa',{headers:{cookie:SESSION_COOKIE+'='+token}}))
  expect(good.status).toBe(200)
  expect(await good.json()).toMatchObject({data:{organizationId:'a',siteId:'sa',memberId:'ma'}})
  const foreign=await handle(new Request('https://qa.invalid/api/core/context?siteId=sb',{headers:{cookie:SESSION_COOKIE+'='+token}}))
  expect(foreign.status).toBe(404)
  expect((await handle(new Request('https://qa.invalid/api/core/context'))).status).toBe(401)
 })
})
