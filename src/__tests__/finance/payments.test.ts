// @vitest-environment node
import {PGlite} from '@electric-sql/pglite'
import {beforeAll,afterAll,it,expect} from 'vitest'
import {readFileSync,readdirSync} from 'node:fs'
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
let firstId:string,secondId:string
beforeAll(async()=>{
 db=new PGlite()
 for(const name of readdirSync('db/migrations').filter(x=>x.endsWith('.sql')).sort())await db.exec(readFileSync('db/migrations/'+name,'utf8'))
 await db.exec(`CREATE ROLE payments_qa NOLOGIN NOSUPERUSER NOBYPASSRLS;
 GRANT USAGE ON SCHEMA operations_core TO payments_qa;
 GRANT SELECT,UPDATE ON operations_core.organization,operations_core.site,operations_core.membership,operations_core.membership_site TO payments_qa;
 GRANT SELECT,INSERT ON operations_core.finance_document,operations_core.finance_payable_decision,operations_core.finance_payment_event,operations_core.audit_event TO payments_qa;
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
it('partial payment exact, replay stable, rejects duplicate ref and mismatched payload',async()=>{
 const r=await handler()(req('POST','ar',payment));expect(r.status).toBe(201);const data=(await r.json()).data;firstId=data.event.id
 expect(data.balance).toEqual({currency:'CLP',totalMinor:'1000',settledMinor:'400',balanceMinor:'600'})
 const retry=await handler()(req('POST','ar',payment));expect(retry.status).toBe(200);expect((await retry.json()).data.event).toEqual(data.event)
 expect((await handler()(req('POST','ar',{...payment,amountMinor:'401'}))).status).toBe(409)
 expect((await handler()(req('POST','ar',payment,'qa-payment-key-0002'))).status).toBe(409)
 for(const invalid of [{currency:'USD'},{amountMinor:'601'},{confirmed:false}])expect((await handler()(req('POST','ar',{...payment,externalRef:'QA bad',...invalid},'qa-payment-key-0003'))).status).toBe(invalid.confirmed===false?400:409)
 const second=await handler()(req('POST','ar',{...payment,amountMinor:'600',externalRef:'QA transfer 2'},'qa-payment-key-0004'));expect(second.status).toBe(201)
 const d=(await second.json()).data;secondId=d.event.id;expect(d.balance.balanceMinor).toBe('0')
})
it('reversal creates a separate immutable event, restores balance once and retains original',async()=>{
 const reversal={kind:'reversal',reversesId:firstId,externalRef:'QA reversal 1',occurredOn:'2026-12-24',reason:'Synthetic reversal confirmation',confirmed:true}
 const r=await handler()(req('POST','ar',reversal,'qa-reversal-key-0001'));expect(r.status).toBe(201)
 const data=(await r.json()).data;expect(data.event).toMatchObject({kind:'reversal',reversesId:firstId,amountMinor:'400'});expect(data.balance.balanceMinor).toBe('400')
 expect((await handler()(req('POST','ar',reversal,'qa-reversal-key-0001'))).status).toBe(200)
 expect((await handler()(req('POST','ar',{...reversal,externalRef:'QA another reversal'},'qa-reversal-key-0002'))).status).toBe(409)
 const list=await handler()(req('GET','ar'));expect((await list.json()).data.events.map((x:{id:string})=>x.id)).toEqual(expect.arrayContaining([firstId,secondId,data.event.id]))
 await expect(withTenantTransaction(pool,session(),sql=>sql.query("DELETE FROM operations_core.finance_payment_event WHERE id=$1",[firstId]),now)).rejects.toThrow()
})
it('payment requires approved payable; cross-tenant, site and roles denied',async()=>{
 const expense={...payment,currency:'USD',amountMinor:'200',externalRef:'QA expense transfer'}
 expect((await handler()(req('POST','ap',expense,'qa-payable-key-0001'))).status).toBe(409)
 const approval=await createPayablesHandler(deps('manager-a'))(req('PATCH','ap',{decision:'approved',reason:'Synthetic approval'}));expect(approval.status).toBe(200)
 const r=await handler()(req('POST','ap',expense,'qa-payable-key-0001'));expect(r.status).toBe(201);expect((await r.json()).data.balance).toEqual({currency:'USD',totalMinor:'500',settledMinor:'200',balanceMinor:'300'})
 expect((await handler('finance-b','b')(req('GET','ar',undefined,'qa-payment-key-0001','sb'))).status).toBe(404)
 expect((await handler()(req('GET','ar',undefined,'qa-payment-key-0001','sa2'))).status).toBe(404)
 expect((await handler('manager-a')(req('GET','ar'))).status).toBe(404)
})
