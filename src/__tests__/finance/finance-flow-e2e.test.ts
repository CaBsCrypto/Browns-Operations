// @vitest-environment node
import {PGlite} from '@electric-sql/pglite'
import {beforeAll,afterAll,it,expect} from 'vitest'
import {readFileSync,readdirSync} from 'node:fs'
import {createCrmDirectoryHandler} from '../../lib/server/crm-directory'
import {createPipelineHandler} from '../../lib/server/crm-pipeline'
import {createQuoteHandler} from '../../lib/server/crm-quotes'
import {createQuoteAcceptanceHandler} from '../../lib/server/quote-acceptance'
import {createReceivablesHandler} from '../../lib/server/finance-documents'
import {createPayablesHandler} from '../../lib/server/finance-payables'
import {createFinancePaymentsHandler} from '../../lib/server/finance-payments'
import {createCashHandler} from '../../lib/server/finance-cash'
import {createFinanceReportHandler} from '../../lib/server/finance-report'
import type {ApiDependencies} from '../../lib/server/core-api'
let db:PGlite,pool:ApiDependencies['pool']
const now=()=>new Date('2026-12-23T06:00Z')
const session=(subject='seller',org='a')=>({subject,activeOrganizationId:org,expiresAt:'2026-12-23T10:00Z',revoked:false})
const deps=(subject='seller',org='a')=>({sessions:{readVerifiedSession:async()=>session(subject,org)},pool,now,allowedOrigin:'https://qa.invalid'})
type Factory=(d:ReturnType<typeof deps>)=>(r:Request)=>Promise<Response>
async function invoke(factory:Factory,subject:string,method:string,query:string,body?:unknown,expected=200,org='a',key='qa-payment-key-0001'){
 const site=org==='a'?'sa':'sb'
 const res=await factory(deps(subject,org))(new Request('https://qa.invalid/flow?siteId='+site+'&'+query,{method,headers:{origin:'https://qa.invalid','content-type':'application/json','idempotency-key':key},...(body===undefined?{}:{body:JSON.stringify(body)})}))
 expect(res.status).toBe(expected)
 return (await res.json()).data
}
beforeAll(async()=>{
 db=new PGlite()
 for(const name of readdirSync('db/migrations').filter(x=>x.endsWith('.sql')).sort())await db.exec(readFileSync('db/migrations/'+name,'utf8'))
 await db.exec(`CREATE ROLE commercial_qa NOLOGIN NOSUPERUSER NOBYPASSRLS;
 GRANT USAGE ON SCHEMA operations_core TO commercial_qa;
 GRANT SELECT,UPDATE ON operations_core.organization,operations_core.site,operations_core.membership,operations_core.membership_site TO commercial_qa;
 GRANT SELECT,INSERT,UPDATE ON operations_core.crm_account,operations_core.crm_contact,operations_core.crm_opportunity,operations_core.work_order,operations_core.work_task,operations_core.work_incident TO commercial_qa;
 GRANT SELECT,INSERT ON operations_core.crm_quote,operations_core.crm_quote_version,operations_core.crm_quote_line,operations_core.quote_acceptance,operations_core.crm_opportunity_history,operations_core.work_order_history,operations_core.work_task_history,operations_core.work_evidence,operations_core.work_review_submission,operations_core.work_review_decision,operations_core.audit_event,operations_core.finance_document,operations_core.finance_payable_decision,operations_core.finance_payment_event,operations_core.finance_cash_movement,operations_core.finance_cash_reconciliation TO commercial_qa;
 GRANT SELECT,INSERT,UPDATE ON operations_core.finance_settlement_guard TO commercial_qa;
 INSERT INTO operations_core.organization(id,name) VALUES('a','A'),('b','B');
 INSERT INTO operations_core.site(organization_id,id,name) VALUES('a','sa','A'),('b','sb','B');
 INSERT INTO operations_core.membership(organization_id,id,subject,role,organization_wide) VALUES
 ('a','f','fin','finance',true),('b','bf','fin-b','finance',true),('a','s','seller','sales',true),('a','o','operator','operations',true),('a','m','manager','manager',true),('b','bs','seller-b','sales',true),('b','bm','manager-b','manager',true);
 SET ROLE commercial_qa;`)
 pool={connect:async()=>({query:<T>(q:string,p?:readonly unknown[])=>db.query<T>(q,p?[...p]:undefined),release:async()=>{}})}
},30000)
afterAll(async()=>db?.close())
it('actual prospect to accepted order, partial settlement, independent cash, financial report',async()=>{
 const account=await invoke(createCrmDirectoryHandler,'seller','POST','kind=accounts',{name:'Fictional Company',reference:'QA001'},201)
 const contact=await invoke(createCrmDirectoryHandler,'seller','POST','kind=contacts',{accountId:account.id,name:'Fictional Contact',email:'qa@example.invalid',phone:null},201)
 await invoke(createCrmDirectoryHandler,'seller-b','POST','kind=contacts',{accountId:account.id,name:'Wrong scope',email:null,phone:null},404,'b')
 const common={ownerMembershipId:'s',title:'Synthetic installation',nextAction:'QA proposal',nextActionAt:'2026-12-24T12:00:00Z'}
 const opp=await invoke(createPipelineHandler,'seller','POST','',{accountId:account.id,contactId:contact.id,...common},201)
 await invoke(createPipelineHandler,'seller','PATCH','id='+opp.id,{...common,expectedRevision:1,stage:'qualified',reason:'Discovery complete'})
 await invoke(createPipelineHandler,'seller','PATCH','id='+opp.id,{...common,expectedRevision:2,stage:'proposal',reason:'Quote requested'})
 const quote=await invoke(createQuoteHandler,'seller','POST','',{opportunityId:opp.id,currency:'CLP',validUntil:'2026-12-30T00:00:00Z',lines:[{description:'Initial draft',quantity:1,unitMinor:'3000'}]},201)
 await invoke(createQuoteHandler,'seller','PATCH','id='+quote.id,{expectedRevision:1,validUntil:'2026-12-30T00:00:00Z',lines:[{description:'Revised draft',quantity:3,unitMinor:'1500'}]})
 const acceptance={quoteId:quote.id,revision:2,acceptanceRef:'QA-accepted-reference',confirmed:true}
 await invoke(createQuoteAcceptanceHandler,'seller','POST','',{...acceptance,revision:1},409)
 await invoke(createQuoteAcceptanceHandler,'seller','POST','',{...acceptance,confirmed:false},400)
 const order=await invoke(createQuoteAcceptanceHandler,'seller','POST','',acceptance,201)
 expect(order).toMatchObject({quoteRevision:2,totalMinor:'4500',status:'confirmed'})
 expect(await invoke(createQuoteAcceptanceHandler,'seller','POST','',acceptance)).toEqual(order)
 await invoke(createQuoteAcceptanceHandler,'seller','POST','',{...acceptance,acceptanceRef:'Other'},409)
 const ar=await invoke(createReceivablesHandler,'fin','POST','',{orderId:order.id,documentRef:'QA invoice',issuedOn:'2026-12-23',dueOn:'2026-12-24'},201)
 expect(ar.totalMinor).toBe('4500')
 const payment=await invoke(createFinancePaymentsHandler,'fin','POST','id='+ar.id,{kind:'payment',currency:'CLP',amountMinor:'1200',externalRef:'QA partial',occurredOn:'2026-12-23',reason:'Synthetic settlement',confirmed:true},201)
 expect(payment.balance.balanceMinor).toBe('3300')
 const expense={documentRef:'QA AP',category:'services',counterpartyLabel:'Fictional vendor',currency:'USD',totalMinor:'1000',issuedOn:'2026-12-23',dueOn:'2026-12-24'}
 const ap=await invoke(createPayablesHandler,'fin','POST','',expense,201)
 await invoke(createPayablesHandler,'fin','POST','',{...expense,documentRef:'QA pending',totalMinor:'300'},201)
 const rejected=await invoke(createPayablesHandler,'fin','POST','',{...expense,documentRef:'QA rejected',totalMinor:'200'},201)
 await invoke(createPayablesHandler,'manager','PATCH','id='+ap.id,{decision:'approved',reason:'Synthetic approval'})
 await invoke(createPayablesHandler,'manager','PATCH','id='+rejected.id,{decision:'rejected',reason:'Synthetic rejection'})
 const p2=await invoke(createFinancePaymentsHandler,'fin','POST','id='+ap.id,{kind:'payment',currency:'USD',amountMinor:'250',externalRef:'QA outgoing',occurredOn:'2026-12-23',reason:'Synthetic expense payment',confirmed:true},201,'a','qa-payment-key-0002')
 const query='from=2026-12-23&to=2026-12-25'
 const before=await invoke(createFinanceReportHandler,'fin','GET',query)
 expect(before.totals[0]).toMatchObject({currency:'CLP',receivable_due_minor:'3300',cash_net_minor:'0',unmatched_event_minor:'1200'})
 const movement={direction:'in',currency:'CLP',amountMinor:'1200',statementRef:'QA statement 1',occurredOn:'2026-12-24',evidenceLabel:'Synthetic statement',confirmed:true}
 const c=await invoke(createCashHandler,'fin','POST','',movement,201)
 await invoke(createCashHandler,'fin','PATCH','id='+c.id,{eventId:payment.event.id,reason:'Matched deposit',confirmed:true},201)
 const c2=await invoke(createCashHandler,'fin','POST','',{...movement,direction:'out',currency:'USD',amountMinor:'250',statementRef:'QA statement 2'},201)
 await invoke(createCashHandler,'fin','PATCH','id='+c2.id,{eventId:p2.event.id,reason:'Matched outgoing',confirmed:true},201)
 const report=await invoke(createFinanceReportHandler,'fin','GET',query)
 expect(report.totals).toEqual([
 {currency:'CLP',receivable_minor:'4500',receivable_settled_minor:'1200',receivable_due_minor:'3300',receivable_overdue_minor:'3300',payable_minor:'0',payable_settled_minor:'0',payable_due_minor:'0',payable_overdue_minor:'0',pending_payable_minor:'0',rejected_payable_minor:'0',cash_in_minor:'1200',cash_out_minor:'0',cash_net_minor:'1200',unmatched_cash_minor:'0',unmatched_event_minor:'0'},
 {currency:'USD',receivable_minor:'0',receivable_settled_minor:'0',receivable_due_minor:'0',receivable_overdue_minor:'0',payable_minor:'1000',payable_settled_minor:'250',payable_due_minor:'750',payable_overdue_minor:'750',pending_payable_minor:'300',rejected_payable_minor:'200',cash_in_minor:'0',cash_out_minor:'250',cash_net_minor:'-250',unmatched_cash_minor:'0',unmatched_event_minor:'0'}
 ])
 const earlier=await invoke(createFinanceReportHandler,'fin','GET','from=2026-12-23&to=2026-12-23')
 expect(earlier.totals[0]).toMatchObject({receivable_due_minor:'3300',receivable_overdue_minor:'0',cash_net_minor:'0'})
 expect((await invoke(createFinanceReportHandler,'fin-b','GET',query,undefined,200,'b')).totals).toEqual([])
 await invoke(createFinanceReportHandler,'seller','GET',query,undefined,404)
 await invoke(createFinanceReportHandler,'manager','GET',query,undefined,404)
 await invoke(createFinanceReportHandler,'fin','GET','from=2026-12-25&to=2026-12-23',undefined,400)
})
