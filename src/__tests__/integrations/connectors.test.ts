// @vitest-environment node
import {PGlite} from '@electric-sql/pglite'
import {beforeAll,afterAll,it,expect} from 'vitest'
import {readFileSync,readdirSync} from 'node:fs'
import {probeAdapter,normalizeClockCandidate,type ConnectorScope,type SyntheticHealthAdapter} from '../../lib/server/connector-contract'
import {createConnectorHandler} from '../../lib/server/connector-registry'
import type {ApiDependencies} from '../../lib/server/core-api'
let db:PGlite,pool:ApiDependencies['pool']
const scope:ConnectorScope={organizationId:'a',siteId:'sa',connectorId:'c',kind:'clock'}
it('bounded transient retry, fatal and timeout do not retry; unconfigured is not healthy',async()=>{
 let n=0;const adapter:SyntheticHealthAdapter={mode:'synthetic',kind:'clock',readHealth:async()=>++n<3?'temporary':'healthy'}
 expect(await probeAdapter(adapter,scope,{sleep:async()=>{}})).toEqual({result:'healthy',attempts:3})
 expect(await probeAdapter(undefined,scope)).toEqual({result:'unconfigured',attempts:0})
 expect(await probeAdapter({...adapter,readHealth:async()=>{throw Error('secret raw provider error')}},scope)).toEqual({result:'fatal',attempts:1})
 expect(await probeAdapter({...adapter,readHealth:async()=>new Promise(()=>{})},scope,{timeoutMs:5})).toEqual({result:'timeout',attempts:1})
 expect(await probeAdapter({...adapter,readHealth:async()=> 'temporary'},scope,{sleep:async()=>{}})).toEqual({result:'temporary',attempts:3})
})
it('clock candidate is site-bound, review-only; rejects biometric payload and malformed dates',()=>{
 const row={eventRef:'QA-event',employeeRef:'QA-emp',siteId:'sa',occurredAt:'2026-12-23T06:00:00Z',action:'in'}
 const r=normalizeClockCandidate(scope,row);expect(r).toMatchObject({requiresReview:true,officialAttendance:false})
 expect(normalizeClockCandidate(scope,row).candidateKey).toBe(r.candidateKey)
 expect(normalizeClockCandidate({...scope,organizationId:'b'},row).candidateKey).not.toBe(r.candidateKey)
 for(const invalid of [{...row,siteId:'sb'},{...row,faceTemplate:'not permitted'},{...row,occurredAt:'2026-02-30T01:00:00Z'}])expect(()=>normalizeClockCandidate(scope,invalid)).toThrow()
})
const now=()=>new Date('2026-12-23T06:00Z')
const session=(subject='admin',org='a')=>({subject,activeOrganizationId:org,expiresAt:'2026-12-23T10:00Z',revoked:false})
let attempts=0
const call=(method:string,body?:unknown,id?:string,subject='admin',org='a',site='sa')=>createConnectorHandler({sessions:{readVerifiedSession:async()=>session(subject,org)},pool,now,allowedOrigin:'https://qa.invalid',syntheticAdapters:{clock:{mode:'synthetic',kind:'clock',readHealth:async()=>++attempts<2?'temporary':'healthy'}}})(new Request('https://qa.invalid/connect?siteId='+site+(id?'&id='+id:''),{method,headers:{origin:'https://qa.invalid','content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})}))
beforeAll(async()=>{
 db=new PGlite()
 for(const n of readdirSync('db/migrations').filter(x=>x.endsWith('.sql')).sort())await db.exec(readFileSync('db/migrations/'+n,'utf8'))
 await db.exec(`CREATE ROLE connector_qa NOLOGIN NOSUPERUSER NOBYPASSRLS;
 GRANT USAGE ON SCHEMA operations_core TO connector_qa;
 GRANT SELECT,UPDATE ON operations_core.organization,operations_core.site,operations_core.membership,operations_core.membership_site TO connector_qa;
 GRANT SELECT,INSERT ON operations_core.connector_definition,operations_core.connector_probe,operations_core.audit_event TO connector_qa;
 INSERT INTO operations_core.organization(id,name) VALUES('a','A'),('b','B');
 INSERT INTO operations_core.site(organization_id,id,name) VALUES('a','sa','A'),('b','sb','B');
 INSERT INTO operations_core.membership(organization_id,id,subject,role,organization_wide) VALUES('a','admin','admin','admin',true),('a','s','sales','sales',true),('b','badmin','admin-b','admin',true);
 SET ROLE connector_qa;`)
 pool={connect:async()=>({query:<T>(q:string,p?:readonly unknown[])=>db.query<T>(q,p?[...p]:undefined),release:async()=>{}})}
},30000)
afterAll(async()=>db?.close())
it('registry is scoped and disconnected; synthetic probe replay returns evidence without a second call',async()=>{
 const payload={kind:'clock',adapter:'synthetic',label:'QA Clock'}
 expect((await call('POST',{...payload,apiKey:'not allowed'})).status).toBe(400)
 expect((await call('POST',{...payload,adapter:'live'})).status).toBe(400)
 expect((await call('POST',payload,undefined,'sales')).status).toBe(403)
 const res=await call('POST',payload);expect(res.status).toBe(201);const data=(await res.json()).data
 expect(data).toMatchObject({connected:false,mode:'synthetic QA'})
 const id=data.id,probe={requestKey:'qa-probe-key-0001'}
 expect((await call('PATCH',probe,id,'admin-b','b','sb')).status).toBe(404)
 const r=await call('PATCH',probe,id);expect(r.status).toBe(201);const d=(await r.json()).data
 expect(d).toMatchObject({probe:{attempts:2,result:'healthy'},connected:false})
 expect((await (await call('PATCH',probe,id)).json()).data).toMatchObject({probe:{id:d.probe.id},replay:true})
 expect(attempts).toBe(2)
 const draft=(await (await call('POST',{...payload,label:'Unknown clock',adapter:'unselected'})).json()).data
 expect((await (await call('PATCH',probe,draft.id)).json()).data.probe).toMatchObject({attempts:0,result:'unconfigured'})
})
