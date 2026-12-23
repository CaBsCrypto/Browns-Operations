// @vitest-environment node
import {PGlite} from '@electric-sql/pglite'
import {beforeAll,afterAll,it,expect,describe} from 'vitest'
import {readFileSync,readdirSync} from 'node:fs'
import {createQuoteHandler} from '../../lib/server/crm-quotes'
import {withTenantTransaction} from '../../lib/server/tenant-transaction'
import type {ApiDependencies} from '../../lib/server/core-api'
let db:PGlite,pool:ApiDependencies['pool']
const now=()=>new Date('2026-12-23T06:00Z')
const session=(subject='sales-a',org='a')=>({subject,activeOrganizationId:org,expiresAt:'2026-12-23T10:00Z',revoked:false})
const h=(subject='sales-a',org='a')=>createQuoteHandler({sessions:{readVerifiedSession:async()=>session(subject,org)},pool,now,allowedOrigin:'https://qa.invalid'})
const req=(method:string,query:string,body?:unknown)=>new Request('https://qa.invalid/quotes?'+query,{method,headers:{origin:'https://qa.invalid','content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})})
const validUntil='2026-12-30T00:00:00Z'
const body={opportunityId:'opp-a',currency:'CLP',validUntil,lines:[{description:'Synthetic Service',quantity:3,unitMinor:'12345'},{description:'Synthetic part',quantity:2,unitMinor:'501'}]}
let quoteId:string
beforeAll(async()=>{
 db=new PGlite()
 for(const name of readdirSync('db/migrations').filter(x=>x.endsWith('.sql')).sort())await db.exec(readFileSync('db/migrations/'+name,'utf8'))
 await db.exec(`CREATE ROLE quote_qa NOLOGIN NOSUPERUSER NOBYPASSRLS;
 GRANT USAGE ON SCHEMA operations_core TO quote_qa;
 GRANT SELECT,UPDATE ON operations_core.organization,operations_core.site,operations_core.membership,operations_core.membership_site,operations_core.crm_account,operations_core.crm_opportunity TO quote_qa;
 GRANT SELECT,INSERT ON operations_core.crm_quote,operations_core.crm_quote_version,operations_core.crm_quote_line,operations_core.audit_event TO quote_qa;
 INSERT INTO operations_core.organization(id,name) VALUES('a','A'),('b','B');
 INSERT INTO operations_core.site(organization_id,id,name) VALUES('a','sa','A'),('b','sb','B');
 INSERT INTO operations_core.membership(organization_id,id,subject,role,organization_wide) VALUES('a','ma','sales-a','sales',true),('b','mb','sales-b','sales',true),('a','hr','hr-a','hr',true);
 INSERT INTO operations_core.crm_account(organization_id,id,site_id,name,name_key) VALUES('a','a1','sa','A1','a1'),('b','b1','sb','B1','b1');
 INSERT INTO operations_core.crm_opportunity(organization_id,id,site_id,account_id,owner_membership_id,title,stage,next_action,next_action_at) VALUES
 ('a','opp-a','sa','a1','ma','Opp A','proposal','Quote','2026-12-24T00:00Z'),
 ('a','lead-a','sa','a1','ma','Lead A','lead','Qualify','2026-12-24T00:00Z'),
 ('b','opp-b','sb','b1','mb','Opp B','proposal','Quote','2026-12-24T00:00Z');
 SET ROLE quote_qa;`)
 pool={connect:async()=>({query:<T>(q:string,p?:readonly unknown[])=>db.query<T>(q,p?[...p]:undefined),release:async()=>{}})}
},30000)
afterAll(async()=>db?.close())
describe('immutable exact quote versions',()=>{
 it('calculates exact CLP amounts in minor units on server',async()=>{
  const res=await h()(req('POST','siteId=sa',body));expect(res.status).toBe(201)
  const {data}=await res.json();quoteId=data.id
  expect(data).toMatchObject({revision:1,totalMinor:'38037',currency:'CLP',lines:[{totalMinor:'37035'},{totalMinor:'1002'}]})
 })
 it('rejects floats, overflow, client-supplied totals, expired quotes and immature stages',async()=>{
  for(const input of [{...body,lines:[{description:'X',quantity:1,unitMinor:'1.23'}]},{...body,lines:[{description:'X',quantity:100000,unitMinor:'999999999999999999'}]},{...body,totalMinor:'0'},{...body,validUntil:'2026-12-22T00:00:00Z'}])expect((await h()(req('POST','siteId=sa',input))).status).toBe(400)
  expect((await h()(req('POST','siteId=sa',{...body,opportunityId:'lead-a'}))).status).toBe(409)
 })
 it('keeps prior revision and currency unchanged, rejects stale update',async()=>{
  const patch={expectedRevision:1,validUntil,lines:[{description:'Changed',quantity:2,unitMinor:'50000'}]}
  const response=await h()(req('PATCH','siteId=sa&id='+quoteId,patch));expect(response.status).toBe(200)
  expect((await response.json()).data).toMatchObject({currency:'CLP',revision:2,totalMinor:'100000'})
  expect((await h()(req('PATCH','siteId=sa&id='+quoteId,patch))).status).toBe(409)
  expect((await h()(req('PATCH','siteId=sa&id='+quoteId,{...patch,currency:'USD'}))).status).toBe(400)
  const prior=(await (await h()(req('GET','siteId=sa&id='+quoteId+'&revision=1'))).json()).data
  expect(prior.quote.totalMinor).toBe('38037');expect(prior.versions.map((v:{revision:number})=>v.revision)).toEqual([2,1])
  await expect(withTenantTransaction(pool,session(),sql=>sql.query('DELETE FROM operations_core.crm_quote_line WHERE quote_id=$1',[quoteId]),now)).rejects.toThrow()
 })
 it('uses bigint beyond JS safe integer precision and preserves decimal strings',async()=>{
  const result=await h()(req('POST','siteId=sa',{...body,lines:[{description:'Synthetic large amount',quantity:3,unitMinor:'9007199254740993'}]}))
  expect(result.status).toBe(201)
  expect((await result.json()).data.totalMinor).toBe('27021597764222979')
 })
 it('retains USD precision and isolates sites, roles and quotes',async()=>{
  const usd=await h()(req('POST','siteId=sa',{...body,currency:'USD',lines:[{description:'Synthetic cents',quantity:3,unitMinor:'199'}]}))
  expect((await usd.json()).data).toMatchObject({currency:'USD',totalMinor:'597'})
  expect((await h('sales-b','b')(req('GET','siteId=sb&id='+quoteId))).status).toBe(404)
  expect((await h('hr-a')(req('GET','siteId=sa&id='+quoteId))).status).toBe(404)
  const list=(await (await h()(req('GET','siteId=sa&opportunityId=opp-a'))).json()).data.quotes
  expect(list).toHaveLength(3)
 })
})
