// @vitest-environment node
import { PGlite } from '@electric-sql/pglite'
import { afterAll,beforeAll,describe,expect,it,vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { createContextHandler,readJsonObject,mapApiError,authorizedApi,type ApiDependencies } from '../../lib/server/core-api'
import type { SqlExecutor } from '../../lib/server/tenant-transaction'
import { GET } from '../../app/api/core/context/route'

let db:PGlite
const now=()=>new Date('2026-12-23T06:00:00Z')
const session={subject:'user-a',activeOrganizationId:'a',expiresAt:'2026-12-23T08:00:00Z',revoked:false}
const get=(query='',headers={})=>new Request('https://qa.invalid/api/core/context'+query,{headers})
let deps:ApiDependencies
beforeAll(async()=>{
  db=new PGlite()
  await db.exec(readFileSync('db/migrations/001_core.sql','utf8'))
  await db.exec(`CREATE ROLE runtime_api NOLOGIN NOSUPERUSER NOBYPASSRLS;
   GRANT USAGE ON SCHEMA operations_core TO runtime_api;
   GRANT SELECT,INSERT,UPDATE ON operations_core.organization,operations_core.site,operations_core.membership,operations_core.membership_site TO runtime_api;
   GRANT SELECT,INSERT ON operations_core.audit_event TO runtime_api;
   INSERT INTO operations_core.organization(id,name) VALUES('a','A'),('b','B');
   INSERT INTO operations_core.site(organization_id,id,name) VALUES('a','allowed','A1'),('a','other','A2'),('b','secret','B1');
   INSERT INTO operations_core.membership(organization_id,id,subject,role) VALUES('a','m1','user-a','employee'),('b','mb','user-b','owner');
   INSERT INTO operations_core.membership(organization_id,id,subject,role,organization_wide,expires_at) VALUES('a','timed','timed-manager','manager',true,'2026-12-23T06:01:00Z');
   INSERT INTO operations_core.membership_site(organization_id,membership_id,site_id) VALUES('a','m1','allowed');
   SET ROLE runtime_api;`)
  deps={sessions:{readVerifiedSession:async()=>session},pool:{connect:async()=>({
    query:<T>(sql:string,params?:readonly unknown[])=>db.query<T>(sql,params?[...params]:undefined),release:async()=>{}
  })},now}
},30000)
afterAll(async()=>{await db?.close()})
describe('protected HTTP handler composition (embedded PostgreSQL and synthetic identity authority)',()=>{
  it('returns minimum selected context, not forged headers',async()=>{
    const response=await createContextHandler(deps)(get('?siteId=allowed',{'x-organization-id':'b','x-role':'owner','x-user-id':'user-b'}))
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).toEqual({data:{organizationId:'a',siteId:'allowed',memberId:'m1'}})
  })
  it('denies absent session before checkout',async()=>{
    const connect=vi.fn(deps.pool.connect)
    const res=await createContextHandler({...deps,sessions:{readVerifiedSession:async()=>null},pool:{connect}})(get())
    expect(res.status).toBe(401);expect(connect).not.toHaveBeenCalled()
  })
  it('denies another tenant selector before checkout',async()=>{
    const connect=vi.fn(deps.pool.connect)
    const res=await createContextHandler({...deps,pool:{connect}})(get('?organizationId=b'))
    expect(res.status).toBe(403);expect(connect).not.toHaveBeenCalled()
  })
  it('makes nonexistent, out-of-scope and other-tenant sites indistinguishable',async()=>{
    for(const id of ['other','secret','missing']){
      const res=await createContextHandler(deps)(get('?siteId='+id))
      expect(res.status).toBe(404);expect(await res.json()).toEqual({error:{code:'NOT_FOUND'}})
    }
  })
  it('validates context selectors',async()=>{
    for(const query of ['?siteId=a&siteId=b','?role=owner','?siteId=','?siteId=%27','?siteId='+('a'.repeat(129))]){
      expect((await createContextHandler(deps)(get(query))).status).toBe(400)
    }
  })
  it('denies a fixed privileged action even if user supplies owner claims',async()=>{
    const operation=vi.fn(async(_sql:SqlExecutor)=>42)
    await expect(authorizedApi(get('',{'x-role':'owner'}),{action:'members:manage'},deps,operation)).rejects.toMatchObject({status:403})
    expect(operation).not.toHaveBeenCalled()
  })
  it('rolls back server-authored mutation if membership expires after authorization but session remains valid',async()=>{
    let instant=now()
    const boundedSession={...session,subject:'timed-manager'}
    const timedDeps={...deps,sessions:{readVerifiedSession:async()=>boundedSession},now:()=>instant}
    const attempted=vi.fn(async(sql:SqlExecutor)=>{
      await sql.query("INSERT INTO operations_core.audit_event(organization_id,id,actor_subject,action,resource_type,resource_id,outcome,occurred_at,correlation_id) VALUES('a','late-a','timed-manager','management:alerts:write','qa','a','allowed',now(),'c')")
      instant=new Date('2026-12-23T06:02:00Z')
    })
    await expect(authorizedApi(get(),{action:'management:alerts:write',siteId:'allowed'},timedDeps,attempted)).rejects.toMatchObject({status:404})
    expect(attempted).toHaveBeenCalledTimes(1)
    await authorizedApi(get(),{action:'organization:read',siteId:'allowed'},deps,async sql=>{
      expect((await sql.query("SELECT id FROM operations_core.audit_event WHERE id='late-a'")).rows).toEqual([])
    })
  })
  it('contains driver/auth failure and never leaks raw error',async()=>{
    const res=await createContextHandler({...deps,sessions:{readVerifiedSession:async()=>{throw new Error('secret db url')}}})(get())
    expect(res.status).toBe(503);expect(await res.json()).toEqual({error:{code:'SERVICE_UNAVAILABLE'}})
  })
  it('public route remains closed without configured real dependencies',async()=>{
    const res=await GET()
    expect(res.status).toBe(503);expect(res.headers.get('cache-control')).toBe('no-store')
  })
})
describe('bounded body handling',()=>{
  const post=(body:string,headers:Record<string,string>={'content-type':'application/json'})=>new Request('https://qa.invalid',{method:'POST',headers,body})
  it('reads valid object',async()=>expect(await readJsonObject(post('{"name":"A"}'))).toEqual({name:'A'}))
  it('rejects wrong type',async()=>expect(readJsonObject(post('{}',{'content-type':'text/plain'}))).rejects.toMatchObject({status:415}))
  it('rejects actual excessive size despite inaccurate declared size',async()=>expect(readJsonObject(post('{"n":"12345"}',{'content-type':'application/json','content-length':'2'}),8)).rejects.toMatchObject({status:413}))
  it('rejects arrays, null and malformed JSON',async()=>{
    for(const body of ['[]','null','{'])await expect(readJsonObject(post(body))).rejects.toMatchObject({status:400})
  })
  it('maps generic failures to safe response',async()=>expect(await mapApiError(new Error('secret')).json()).toEqual({error:{code:'SERVICE_UNAVAILABLE'}}))
})
