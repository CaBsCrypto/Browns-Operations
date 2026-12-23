// @vitest-environment node
import {PGlite} from '@electric-sql/pglite'
import {beforeAll,afterAll,it,expect} from 'vitest'
import {readFileSync,readdirSync} from 'node:fs'
import {createCashHandler} from '../../lib/server/finance-cash'
import {createFinancePaymentsHandler} from '../../lib/server/finance-payments'
import {createPayablesHandler} from '../../lib/server/finance-payables'
import {withTenantTransaction} from '../../lib/server/tenant-transaction'
import type {ApiDependencies} from '../../lib/server/core-api'
let db:PGlite,pool:ApiDependencies['pool']
const now=()=>new Date('2026-12-23T06:00Z')
const session=(subject='finance-a',org='a')=>({subject,activeOrganizationId:org,expiresAt:'2026-12-23T10:00Z',revoked:false})
const deps=(subject='finance-a',org='a')=>({sessions:{readVerifiedSession:async()=>session(subject,org)},pool,now,allowedOrigin:'https://qa.invalid'})
const handler=(subject='finance-a',org='a')=>createFinancePaymentsHandler(deps(subject,org))
const req=(method:string,id:string,body?:unknown,key='qa-payment-key-0001',site='sa')=>new Request('https://qa.invalid/payment?siteId='+site+'&id='+id,{method,headers:{origin:'https://qa.invalid','content-type':'application/json','idempotency-key':key},...(body===undefined?{}:{body:JSON.stringify(body)})})
const payment={kind:'payment',currency:'CLP',amountMinor:'400',externalRef:'QA transfer 1',occurredOn:'2026-12-23',reason:'Synthetic recorded payment',confirmed:true}

beforeAll(async()=>{
 db=new PGlite()
 for(const name of readdirSync('db/migrations').filter(x=>x.endsWith('.sql')).sort())await db.exec(readFileSync('db/migrations/'+name,'utf8'))
 await db.exec(`CREATE ROLE payments_qa NOLOGIN NOSUPERUSER NOBYPASSRLS;
 GRANT USAGE ON SCHEMA operations_core TO payments_qa;
 GRANT SELECT,UPDATE ON operations_core.organization,operations_core.site,operations_core.membership,operations_core.membership_site TO payments_qa;
 GRANT SELECT,INSERT ON operations_core.finance_document,operations_core.finance_payable_decision,operations_core.finance_payment_event,operations_core.finance_cash_movement,operations_core.finance_cash_reconciliation,operations_core.audit_event TO payments_qa;
 GRANT SELECT,INSERT,UPDATE ON operations_core.finance_settlement_guard TO payments_qa;
 INSERT INTO operations_core.organization(id,name) VALUES('a','A'),('b','B');
 INSERT INTO operations_core.site(organization_id,id,name) VALUES('a','sa','A'),('a','sa2','A2'),('b','sb','B');
 INSERT INTO operations_core.membership(organization_id,id,subject,role,organization_wide) VALUES('a','f','finance-a','finance',false),('a','s','sales-a','sales',true),('b','bf','finance-b','finance',true),('a','m','manager-a','manager',false);
 INSERT INTO operations_core.membership_site(organization_id,membership_id,site_id) VALUES('a','f','sa'),('a','m','sa');
 INSERT INTO operations_core.crm_account(organization_id,id,site_id,name,name_key) VALUES('a','a1','sa','A1','a1');
 INSERT INTO operations_core.crm_opportunity(organization_id,id,site_id,account_id,owner_membership_id,title,stage,next_action,next_action_at) VALUES('a','opp','sa','a1','s','Opp','won',NULL,NULL);
 INSERT INTO operations_core.crm_quote(organization_id,id,site_id,opportunity_id,currency) VALUES('a','q','sa','opp','CLP');
 INSERT INTO operations_core.crm_quote_version(organization_id,quote_id,revision,valid_until,total_minor,created_by) VALUES('a','q',1,'2026-12-30T00:00Z',1000,'sales-a');
 INSERT INTO operations_core.work_order(organization_id,id,site_id,opportunity_id,account_id,quote_id,quote_revision,currency,total_minor) VALUES('a','w','sa','opp','a1','q',1,'CLP',1000);
 INSERT INTO operations_core.quote_acceptance(organization_id,order_id,accepted_by,acceptance_ref) VALUES('a','w','sales-a','QA');
 INSERT INTO operations_core.finance_document(organization_id,id,site_id,kind,order_id,document_ref,reference_key,currency,total_minor,issued_on,due_on,status,created_by)
 VALUES('a','ar','sa','receivable','w','QA AR','qa ar','CLP',1000,'2026-12-23','2027-01-15','approved','finance-a');
 INSERT INTO operations_core.finance_document(organization_id,id,site_id,kind,document_ref,reference_key,currency,total_minor,issued_on,due_on,category,counterparty_label,status,created_by)
 VALUES('a','ap','sa','payable','QA AP','qa ap','USD',500,'2026-12-23','2027-01-15','services','Fictional provider','pending','finance-a');
 SET ROLE payments_qa;`)
 pool={connect:async()=>({query:<T>(q:string,p?:readonly unknown[])=>db.query<T>(q,p?[...p]:undefined),release:async()=>{}})}
},30000)
afterAll(async()=>db?.close())
const cash=(method:string,body?:unknown,id?:string,subject='finance-a',org='a',site='sa')=>createCashHandler(deps(subject,org))(new Request('https://qa.invalid/cash?siteId='+site+(id?'&id='+id:method==='GET'?'&from=2026-12-23&to=2026-12-24':''),{method,headers:{origin:'https://qa.invalid','content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})}))
const movement={direction:'in',currency:'CLP',amountMinor:'400',statementRef:'QA bank line 1',occurredOn:'2026-12-23',evidenceLabel:'Synthetic independent statement',confirmed:true}
let eventId:string,movementId:string
it('settlement is not cash; confirmed independent movement is cash even unmatched',async()=>{
 const paid=await handler()(req('POST','ar',payment));expect(paid.status).toBe(201);eventId=(await paid.json()).data.event.id
 const empty=await cash('GET');expect(empty.status).toBe(200);expect((await empty.json()).data.totals).toEqual([{currency:'CLP',cash_in_minor:'0',cash_out_minor:'0',cash_net_minor:'0',unmatched_cash_minor:'0',unmatched_cash_count:0,unmatched_event_minor:'400',unmatched_event_count:1}])
 expect((await cash('POST',{...movement,confirmed:false})).status).toBe(400)
 const r=await cash('POST',movement);expect(r.status).toBe(201);movementId=(await r.json()).data.id
 expect((await cash('POST',movement)).status).toBe(409)
 const d=(await (await cash('GET')).json()).data
 expect(d.totals[0]).toMatchObject({cash_net_minor:'400',unmatched_cash_minor:'400',unmatched_event_minor:'400'})
})
it('exact match once; direction, amount, currency and scope cannot be bypassed',async()=>{
 const link={eventId,reason:'Matched statement evidence',confirmed:true}
 for(const [i,bad] of [{direction:'out'},{amountMinor:'401'},{currency:'USD'}].entries()){
  const r=await cash('POST',{...movement,...bad,statementRef:'QA mismatch '+i});expect(r.status).toBe(201)
  expect((await cash('PATCH',link,(await r.json()).data.id)).status).toBe(409)
 }
 expect((await cash('PATCH',link,movementId,'finance-b','b','sb')).status).toBe(404)
 expect((await cash('PATCH',link,movementId,'sales-a')).status).toBe(404)
 expect((await cash('PATCH',link,movementId)).status).toBe(201)
 expect((await cash('PATCH',link,movementId)).status).toBe(409)
 const d=(await (await cash('GET')).json()).data
 expect(d.totals.find((r:{currency:string})=>r.currency==='CLP')).toMatchObject({cash_in_minor:'801',cash_out_minor:'400',cash_net_minor:'401',unmatched_cash_minor:'801',unmatched_event_minor:'0'})
 expect((await cash('GET',undefined,undefined,'manager-a')).status).toBe(404)
 await expect(withTenantTransaction(pool,session(),sql=>sql.query('DELETE FROM operations_core.finance_cash_movement WHERE id=$1',[movementId]),now)).rejects.toThrow()
})
it('reversal has opposite cash direction; never removes a previous match',async()=>{
 const r=await handler()(req('POST','ar',{kind:'reversal',reversesId:eventId,externalRef:'QA reversal',occurredOn:'2026-12-24',reason:'Synthetic reversal',confirmed:true},'qa-reversal-key-0001'));expect(r.status).toBe(201)
 const out=await cash('POST',{...movement,direction:'out',statementRef:'QA bank reversal',occurredOn:'2026-12-24'});expect(out.status).toBe(201)
 expect((await cash('PATCH',{eventId:(await r.json()).data.event.id,reason:'Matched reversal',confirmed:true},(await out.json()).data.id)).status).toBe(201)
 const d=(await (await cash('GET')).json()).data
 expect(d.totals.find((r:{currency:string})=>r.currency==='CLP')).toMatchObject({cash_net_minor:'1',unmatched_event_count:0})
 expect(d.movements.filter((m:{event_id:string|null})=>m.event_id)).toHaveLength(2)
})
