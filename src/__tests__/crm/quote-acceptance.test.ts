// @vitest-environment node
import {PGlite} from '@electric-sql/pglite'
import {beforeAll,afterAll,it,expect,describe} from 'vitest'
import {readFileSync,readdirSync} from 'node:fs'
import {createQuoteHandler} from '../../lib/server/crm-quotes'
import {createQuoteAcceptanceHandler} from '../../lib/server/quote-acceptance'
import {withTenantTransaction} from '../../lib/server/tenant-transaction'
import type {ApiDependencies} from '../../lib/server/core-api'
let db:PGlite,pool:ApiDependencies['pool']
const now=()=>new Date('2026-12-23T06:00Z')
const session=(subject='sales-a',org='a')=>({subject,activeOrganizationId:org,expiresAt:'2026-12-23T10:00Z',revoked:false})
const deps=(subject='sales-a',org='a')=>({sessions:{readVerifiedSession:async()=>session(subject,org)},pool,now,allowedOrigin:'https://qa.invalid'})
const req=(method:string,query:string,body:unknown)=>new Request('https://qa.invalid/'+query,{method,headers:{origin:'https://qa.invalid','content-type':'application/json'},body:JSON.stringify(body)})
const base={opportunityId:'opp-a',currency:'CLP',validUntil:'2026-12-30T00:00:00Z',lines:[{description:'Synthetic service',quantity:3,unitMinor:'1000'}]}
let quoteId:string,secondQuote:string
beforeAll(async()=>{
 db=new PGlite()
 for(const name of readdirSync('db/migrations').filter(x=>x.endsWith('.sql')).sort())await db.exec(readFileSync('db/migrations/'+name,'utf8'))
 await db.exec(`CREATE ROLE acceptance_qa NOLOGIN NOSUPERUSER NOBYPASSRLS;
 GRANT USAGE ON SCHEMA operations_core TO acceptance_qa;
 GRANT SELECT,UPDATE ON operations_core.organization,operations_core.site,operations_core.membership,operations_core.membership_site,operations_core.crm_account,operations_core.crm_opportunity TO acceptance_qa;
 GRANT SELECT,INSERT ON operations_core.crm_quote,operations_core.crm_quote_version,operations_core.crm_quote_line,operations_core.work_order,operations_core.quote_acceptance,operations_core.work_order_history,operations_core.crm_opportunity_history,operations_core.audit_event TO acceptance_qa;
 INSERT INTO operations_core.organization(id,name) VALUES('a','A'),('b','B');
 INSERT INTO operations_core.site(organization_id,id,name) VALUES('a','sa','A'),('b','sb','B');
 INSERT INTO operations_core.membership(organization_id,id,subject,role,organization_wide) VALUES('a','ma','sales-a','sales',true),('b','mb','sales-b','sales',true),('a','hr','hr-a','hr',true);
 INSERT INTO operations_core.crm_account(organization_id,id,site_id,name,name_key) VALUES('a','a1','sa','A1','a1'),('b','b1','sb','B1','b1');
 INSERT INTO operations_core.crm_opportunity(organization_id,id,site_id,account_id,owner_membership_id,title,stage,next_action,next_action_at) VALUES
 ('a','opp-a','sa','a1','ma','Opp A','proposal','Quote','2026-12-24T00:00Z'),
 ('b','opp-b','sb','b1','mb','Opp B','proposal','Quote','2026-12-24T00:00Z'),('a','opp-f','sa','a1','ma','Fail','proposal','Quote','2026-12-24T00:00Z');
 SET ROLE acceptance_qa;`)
 pool={connect:async()=>({query:<T>(q:string,p?:readonly unknown[])=>db.query<T>(q,p?[...p]:undefined),release:async()=>{}})}
 const quotes=createQuoteHandler(deps())
 const first=await quotes(req('POST','quotes?siteId=sa',base));quoteId=(await first.json()).data.id
 const updated=await quotes(req('PATCH','quotes?siteId=sa&id='+quoteId,{expectedRevision:1,validUntil:base.validUntil,lines:[{description:'Revision',quantity:2,unitMinor:'2000'}]}));expect(updated.status).toBe(200)
 const second=await quotes(req('POST','quotes?siteId=sa',base));secondQuote=(await second.json()).data.id
},30000)
afterAll(async()=>db?.close())
describe('recorded quote acceptance to single work order',()=>{
 const accept=(id:string,revision=2,acceptanceRef='QA-evidence-1')=>({quoteId:id,revision,acceptanceRef,confirmed:true})
 it('rejects previous revision and requires explicit confirmation and scoped sales permissions',async()=>{
  const h=createQuoteAcceptanceHandler(deps())
  expect((await h(req('POST','accept?siteId=sa',accept(quoteId,1)))).status).toBe(409)
  expect((await h(req('POST','accept?siteId=sa',{...accept(quoteId),confirmed:false}))).status).toBe(400)
  expect((await createQuoteAcceptanceHandler(deps('hr-a'))(req('POST','accept?siteId=sa',accept(quoteId)))).status).toBe(404)
  expect((await createQuoteAcceptanceHandler(deps('sales-b','b'))(req('POST','accept?siteId=sb',accept(quoteId)))).status).toBe(404)
 })
 it('rejects expired quote before acceptance',async()=>{
  const later={...deps(),now:()=>new Date('2026-12-31T00:00Z'),sessions:{readVerifiedSession:async()=>({...session(),expiresAt:'2027-01-01T00:00Z'})}}
  expect((await createQuoteAcceptanceHandler(later)(req('POST','accept?siteId=sa',accept(quoteId)))).status).toBe(409)
 })
 it('rolls back both order and stage if a downstream history write fails',async()=>{
  const q=await createQuoteHandler(deps())(req('POST','quotes?siteId=sa',{...base,opportunityId:'opp-f'}))
  const id=(await q.json()).data.id
  const faulty={connect:async()=>{
   const conn=await pool.connect()
   return {...conn,query:async<T>(text:string,params?:readonly unknown[])=>{
    if(text.includes('INSERT INTO operations_core.work_order_history'))throw new Error('synthetic failure')
    return conn.query<T>(text,params)
   }}
  }}
  expect((await createQuoteAcceptanceHandler({...deps(),pool:faulty})(req('POST','accept?siteId=sa',accept(id,1)))).status).toBe(503)
  const state=await withTenantTransaction(pool,session(),async sql=>({
   orders:(await sql.query("SELECT id FROM operations_core.work_order WHERE opportunity_id='opp-f'")).rows,
   opp:(await sql.query("SELECT stage FROM operations_core.crm_opportunity WHERE id='opp-f'")).rows,
  }),now)
  expect(state).toEqual({orders:[],opp:[{stage:'proposal'}]})
 })
 it('atomically confirms order from exact quote, updates pipeline, idempotently replays and rejects competing acceptance',async()=>{
  const h=createQuoteAcceptanceHandler(deps()),body=accept(quoteId)
  const first=await h(req('POST','accept?siteId=sa',body));expect(first.status).toBe(201)
  const {data}=await first.json();expect(data).toMatchObject({quoteId,quoteRevision:2,totalMinor:'4000',currency:'CLP',status:'confirmed'})
  const retry=await h(req('POST','accept?siteId=sa',body));expect(retry.status).toBe(200);expect((await retry.json()).data).toEqual(data)
  expect((await h(req('POST','accept?siteId=sa',accept(secondQuote,1)))).status).toBe(409)
  expect((await h(req('POST','accept?siteId=sa',accept(quoteId,2,'different-ref')))).status).toBe(409)
  const evidence=await withTenantTransaction(pool,session(),async sql=>({
   orders:(await sql.query('SELECT id FROM operations_core.work_order')).rows,
   stage:(await sql.query("SELECT stage,revision,next_action FROM operations_core.crm_opportunity WHERE id='opp-a'")).rows,
   history:(await sql.query("SELECT status FROM operations_core.work_order_history WHERE order_id=$1",[data.id])).rows,
  }),now)
  expect(evidence.orders).toEqual([{id:data.id}]);expect(evidence.stage).toEqual([{stage:'won',revision:2,next_action:null}]);expect(evidence.history).toEqual([{status:'confirmed'}])
  expect((await createQuoteHandler(deps())(req('PATCH','quotes?siteId=sa&id='+quoteId,{expectedRevision:2,validUntil:base.validUntil,lines:base.lines}))).status).toBe(409)
 })
})
