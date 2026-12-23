// @vitest-environment node
import {PGlite} from '@electric-sql/pglite'
import {beforeAll,afterAll,it,describe,expect,vi} from 'vitest'
import {readFileSync,readdirSync} from 'node:fs'
import {createConsentHandler,LAB_CONSENT_VERSION,type ConsentRow} from '../../lib/server/verification-consent'
import {verifyDeclaredIdentity,type SelectedIdentity,type OneToOneProof} from '../../lib/server/face-verification-boundary'
import type {ApiDependencies} from '../../lib/server/core-api'
import {withTenantTransaction} from '../../lib/server/tenant-transaction'
let db:PGlite,pool:ApiDependencies['pool']
const now=()=>new Date('2026-12-23T06:00Z')
const session=(subject='person-a',org='a')=>({subject,activeOrganizationId:org,expiresAt:'2026-12-23T09:00Z',revoked:false})
const handler=(subject='person-a',org='a')=>createConsentHandler({sessions:{readVerifiedSession:async()=>session(subject,org)},pool,now,allowedOrigin:'https://qa.invalid'})
const req=(method:string,body?:unknown,site='sa')=>new Request('https://qa.invalid/consent?siteId='+site,{method,headers:{origin:'https://qa.invalid','content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})})
const body=(decision:string)=>({decision,policyVersion:LAB_CONSENT_VERSION,confirmed:true})
beforeAll(async()=>{
 db=new PGlite()
 for(const name of readdirSync('db/migrations').filter(x=>x.endsWith('.sql')).sort())await db.exec(readFileSync('db/migrations/'+name,'utf8'))
 await db.exec(`CREATE ROLE consent_qa NOLOGIN NOSUPERUSER NOBYPASSRLS;
 GRANT USAGE ON SCHEMA operations_core TO consent_qa;
 GRANT SELECT,UPDATE ON operations_core.organization,operations_core.site,operations_core.membership,operations_core.membership_site,operations_core.employee TO consent_qa;
 GRANT SELECT,INSERT ON operations_core.verification_consent_event,operations_core.audit_event TO consent_qa;
 INSERT INTO operations_core.organization(id,name) VALUES('a','A'),('b','B');
 INSERT INTO operations_core.site(organization_id,id,name) VALUES('a','sa','A'),('b','sb','B');
 INSERT INTO operations_core.membership(organization_id,id,subject,role,organization_wide) VALUES('a','ma','person-a','employee',false),('a','ha','hr-a','hr',true),('b','mb','person-b','employee',false);
 INSERT INTO operations_core.membership_site(organization_id,membership_id,site_id) VALUES('a','ma','sa'),('b','mb','sb');
 INSERT INTO operations_core.employee(organization_id,id,site_id,employee_code,display_name,membership_id) VALUES('a','ea','sa','1','Synthetic A','ma'),('b','eb','sb','1','Synthetic B','mb');
 SET ROLE consent_qa;`)
 pool={connect:async()=>({query:<T>(q:string,p?:readonly unknown[])=>db.query<T>(q,p?[...p]:undefined),release:async()=>{}})}
},30000)
afterAll(async()=>db?.close())
describe('voluntary consent metadata only (embedded DB)',()=>{
 it('starts with no consent, alternatives remain and explicit consent and withdrawal are append-only',async()=>{
  const h=handler()
  expect((await (await h(req('GET'))).json()).data).toMatchObject({status:'not_granted',alternatives:['qr','code']})
  expect((await h(req('POST',{...body('granted'),confirmed:false}))).status).toBe(400)
  expect((await (await h(req('POST',body('granted')))).json()).data.status).toBe('granted')
  expect((await (await h(req('POST',body('revoked')))).json()).data).toMatchObject({status:'revoked',alternatives:['qr','code']})
  const rows=await withTenantTransaction(pool,session(),sql=>sql.query('SELECT decision FROM operations_core.verification_consent_event ORDER BY sequence'),now)
  expect(rows.rows).toEqual([{decision:'granted'},{decision:'revoked'}])
  await expect(withTenantTransaction(pool,session(),sql=>sql.query("DELETE FROM operations_core.verification_consent_event"),now)).rejects.toThrow()
 })
 it('allows withdrawal but not new consent after employee deactivation',async()=>{
  await withTenantTransaction(pool,session(),sql=>sql.query("UPDATE operations_core.employee SET active=false,deactivated_at=now() WHERE id='ea'"),now)
  const h=handler()
  expect((await h(req('POST',body('granted')))).status).toBe(403)
  expect((await h(req('POST',body('revoked')))).status).toBe(201)
 })
 it('cannot grant on behalf of another employee or access another company',async()=>{
  expect((await handler('hr-a')(req('POST',{...body('granted'),employeeId:'ea'}))).status).toBe(400)
  expect((await handler('hr-a')(req('POST',body('granted')))).status).toBe(404)
  expect((await handler()(req('POST',body('granted'),'sb'))).status).toBe(404)
  expect((await (await handler('person-b','b')(req('GET',undefined,'sb'))).json()).data.status).toBe('not_granted')
 })
})
describe('one-to-one policy boundary with synthetic engine only',()=>{
 const terminal={deviceId:'device-a',organizationId:'a',siteId:'sa',active:true,expiresAt:'2026-12-23T08:00Z'}
 const consent:ConsentRow={id:'c',sequence:1,policy_version:LAB_CONSENT_VERSION,decision:'granted',occurred_at:'2026-12-23T01:00Z',expires_at:'2026-12-24T01:00Z'}
 const selected:SelectedIdentity={organizationId:'a',siteId:'sa',employeeId:'ea',subject:'person-a',active:true,consent}
 const proof:OneToOneProof={organizationId:'a',siteId:'sa',deviceId:'device-a',employeeId:'ea',subject:'person-a',challengeId:'challenge-a',matched:true,liveness:'passed',expiresAt:'2026-12-23T07:00Z'}
 function fixture(identity:SelectedIdentity=selected,evidence:OneToOneProof=proof){
  return {directory:{loadSelected:vi.fn(async()=>identity)},engine:{verifySelected:vi.fn(async()=>evidence)},now}
 }
 it('never invokes engine without current consent and offers both alternatives',async()=>{
  for(const row of [null,{...consent,decision:'revoked' as const},{...consent,expires_at:'2026-12-23T05:00Z'},{...consent,policy_version:'old'}]){
   const d=fixture({...selected,consent:row})
   expect(await verifyDeclaredIdentity(d,terminal,'ea','challenge-a')).toEqual({ok:false,reason:'consent_required',alternatives:['qr','code']})
   expect(d.engine.verifySelected).not.toHaveBeenCalled()
  }
 })
 it('denies mismatched identity, challenge, terminal and missing presentation-attack assurance',async()=>{
  for(const evidence of [{...proof,subject:'other'},{...proof,deviceId:'other'},{...proof,challengeId:'other'},{...proof,matched:false},{...proof,liveness:'unavailable' as const},{...proof,liveness:'failed' as const}]){
   expect((await verifyDeclaredIdentity(fixture(selected,evidence),terminal,'ea','challenge-a')).ok).toBe(false)
  }
 })
 it('refreshes consent after provider check and caps ephemeral proof at 30 seconds',async()=>{
  const d=fixture();expect(await verifyDeclaredIdentity(d,terminal,'ea','challenge-a')).toMatchObject({ok:true,proof:{employeeId:'ea',expiresAt:'2026-12-23T06:00:30.000Z'}})
  const revoked=fixture()
  revoked.directory.loadSelected.mockResolvedValueOnce(selected).mockResolvedValueOnce({...selected,consent:{...consent,id:'r',decision:'revoked'}})
  expect(await verifyDeclaredIdentity(revoked,terminal,'ea','challenge-a')).toMatchObject({ok:false,reason:'consent_required'})
  expect(revoked.directory.loadSelected).toHaveBeenCalledTimes(2)
 })
})
