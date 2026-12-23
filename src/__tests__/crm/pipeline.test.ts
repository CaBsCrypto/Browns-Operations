// @vitest-environment node
import {PGlite} from '@electric-sql/pglite'
import {beforeAll,afterAll,it,expect,describe} from 'vitest'
import {readFileSync,readdirSync} from 'node:fs'
import {createPipelineHandler} from '../../lib/server/crm-pipeline'
import type {ApiDependencies} from '../../lib/server/core-api'
let db:PGlite,pool:ApiDependencies['pool']
const now=()=>new Date('2026-12-23T06:00Z')
const h=(subject='sales-a',org='a')=>createPipelineHandler({sessions:{readVerifiedSession:async()=>({subject,activeOrganizationId:org,expiresAt:'2026-12-23T10:00Z',revoked:false})},pool,now,allowedOrigin:'https://qa.invalid'})
const req=(method:string,query:string,body?:unknown)=>new Request('https://qa.invalid/pipeline?'+query,{method,headers:{origin:'https://qa.invalid','content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})})
const prospect={accountId:'a1',contactId:'c1',ownerMembershipId:'ma',title:'Synthetic deal',nextAction:'Discovery call (not sent)',nextActionAt:'2026-12-24T12:00:00Z'}
let oppId:string
beforeAll(async()=>{
 db=new PGlite()
 for(const name of readdirSync('db/migrations').filter(x=>x.endsWith('.sql')).sort())await db.exec(readFileSync('db/migrations/'+name,'utf8'))
 await db.exec(`CREATE ROLE pipeline_qa NOLOGIN NOSUPERUSER NOBYPASSRLS;
 GRANT USAGE ON SCHEMA operations_core TO pipeline_qa;
 GRANT SELECT,UPDATE ON operations_core.organization,operations_core.site,operations_core.membership,operations_core.membership_site,operations_core.crm_account,operations_core.crm_contact TO pipeline_qa;
 GRANT SELECT,INSERT,UPDATE ON operations_core.crm_opportunity TO pipeline_qa;
 GRANT SELECT,INSERT ON operations_core.crm_opportunity_history,operations_core.audit_event TO pipeline_qa;
 INSERT INTO operations_core.organization(id,name) VALUES('a','A'),('b','B');
 INSERT INTO operations_core.site(organization_id,id,name) VALUES('a','sa','A'),('a','sa2','A2'),('b','sb','B');
 INSERT INTO operations_core.membership(organization_id,id,subject,role,organization_wide) VALUES('a','ma','sales-a','sales',true),('a','ma2','sales-a2','sales',false),('a','hr','hr-a','hr',true),('b','mb','sales-b','sales',true);
 INSERT INTO operations_core.membership_site(organization_id,membership_id,site_id) VALUES('a','ma2','sa2');
 INSERT INTO operations_core.crm_account(organization_id,id,site_id,name,name_key) VALUES('a','a1','sa','A1','a1'),('a','a2','sa','A2','a2'),('b','b1','sb','B1','b1');
 INSERT INTO operations_core.crm_contact(organization_id,id,site_id,account_id,name,contact_key) VALUES('a','c1','sa','a1','C1','name:c1'),('a','c2','sa','a2','C2','name:c2');
 SET ROLE pipeline_qa;`)
 pool={connect:async()=>({query:<T>(q:string,p?:readonly unknown[])=>db.query<T>(q,p?[...p]:undefined),release:async()=>{}})}
},30000)
afterAll(async()=>db?.close())
describe('opportunity pipeline and Kanban projection',()=>{
 it('creates lead with owner and next action, grouped in board',async()=>{
  const res=await h()(req('POST','siteId=sa',prospect));expect(res.status).toBe(201);const {data}=await res.json();oppId=data.id
  expect(data).toMatchObject({stage:'lead',revision:1,ownerMembershipId:'ma',nextAction:prospect.nextAction})
  const board=await h()(req('GET','siteId=sa&ownerId=ma'))
  expect((await board.json()).data.columns.find((x:{stage:string})=>x.stage==='lead').opportunities).toMatchObject([{id:oppId}])
 })
 it('validates linked account/contact, owner role and site, and rejects missing next action',async()=>{
  for(const invalid of [{...prospect,contactId:'c2'},{...prospect,accountId:'b1'},{...prospect,ownerMembershipId:'ma2'},{...prospect,ownerMembershipId:'hr'}])expect((await h()(req('POST','siteId=sa',invalid))).status).toBe(404)
  expect((await h()(req('POST','siteId=sa',{...prospect,nextAction:''}))).status).toBe(400)
 })
 it('transitions with version and history, refuses skipping/claiming won',async()=>{
  const patch={expectedRevision:1,ownerMembershipId:'ma',title:prospect.title,stage:'proposal',nextAction:'Draft',nextActionAt:'2026-12-24T12:00:00Z',reason:'Qualification recorded'}
  expect((await h()(req('PATCH','siteId=sa&id='+oppId,patch))).status).toBe(409)
  expect((await h()(req('PATCH','siteId=sa&id='+oppId,{...patch,stage:'won'}))).status).toBe(400)
  expect((await h()(req('PATCH','siteId=sa&id='+oppId,{...patch,stage:'qualified'}))).status).toBe(200)
  expect((await h()(req('PATCH','siteId=sa&id='+oppId,{...patch,stage:'qualified'}))).status).toBe(409)
  expect((await h()(req('PATCH','siteId=sa&id='+oppId,{...patch,expectedRevision:2}))).status).toBe(200)
  const history=(await (await h()(req('GET','siteId=sa&id='+oppId))).json()).data
  expect(history.history.map((x:{stage:string})=>x.stage)).toEqual(['proposal','qualified','lead'])
  expect(history.opportunity.revision).toBe(3)
 })
 it('isolates site, other tenant and non-CRM roles',async()=>{
  expect((await h('sales-a2')(req('GET','siteId=sa&id='+oppId))).status).toBe(404)
  expect((await h('sales-b','b')(req('GET','siteId=sb&id='+oppId))).status).toBe(404)
  expect((await h('hr-a')(req('GET','siteId=sa'))).status).toBe(404)
 })
})
