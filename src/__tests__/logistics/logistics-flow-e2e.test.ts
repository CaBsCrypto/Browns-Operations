// @vitest-environment node
import {PGlite} from '@electric-sql/pglite'
import {startNativeFixture,type NativeFixture} from '../../../qa/native-postgres'
import {beforeAll,afterAll,it,expect} from 'vitest'
import {readFileSync,readdirSync} from 'node:fs'
import {createCrmDirectoryHandler} from '../../lib/server/crm-directory'
import {createPipelineHandler} from '../../lib/server/crm-pipeline'
import {createQuoteHandler} from '../../lib/server/crm-quotes'
import {createQuoteAcceptanceHandler} from '../../lib/server/quote-acceptance'
import {createInventoryCatalogHandler} from '../../lib/server/inventory-catalog'
import {createPurchaseHandler} from '../../lib/server/inventory-purchases'
import {createStockHandler} from '../../lib/server/inventory-stock'
import {createReservationHandler} from '../../lib/server/inventory-reservation'
import {createShipmentHandler} from '../../lib/server/logistics-shipment'
import {createDeliveryHandler} from '../../lib/server/logistics-delivery'
import {createManagementAlertsHandler,createApprovalQueueHandler} from '../../lib/server/management-alerts'
import {createPayablesHandler} from '../../lib/server/finance-payables'
import {createManagementHandler} from '../../lib/server/management-kpis'
import {QA_MANAGEMENT_SNAPSHOT} from '../../lib/operations/management-qa'
import {createAttendanceHandler} from '../../lib/server/people-attendance'
import {createPeopleDirectoryHandler} from '../../lib/server/people-directory'
import {createReceivablesHandler} from '../../lib/server/finance-documents'
import {createFinancePaymentsHandler} from '../../lib/server/finance-payments'
import {createCashHandler} from '../../lib/server/finance-cash'
import {createReturnHandler} from '../../lib/server/logistics-returns'
import type {ApiDependencies} from '../../lib/server/core-api'
let db:PGlite,pool:ApiDependencies['pool'];let failAudit=false
const nativeMode=process.env.BROWNS_NATIVE_QA==='1';let native:NativeFixture|undefined
const auditFailure=(q:string)=>{if(failAudit&&q.startsWith('INSERT INTO operations_core.audit_event'))throw Error('synthetic audit failure')}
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
 const migrations=readdirSync('db/migrations').filter(x=>x.endsWith('.sql')).sort().map(name=>readFileSync('db/migrations/'+name,'utf8'))
 const seed=`CREATE ROLE commercial_qa NOLOGIN NOSUPERUSER NOBYPASSRLS;
 GRANT USAGE ON SCHEMA operations_core TO commercial_qa;
 GRANT SELECT,UPDATE ON operations_core.organization,operations_core.site,operations_core.membership,operations_core.membership_site TO commercial_qa;
 GRANT SELECT,INSERT,UPDATE ON operations_core.crm_account,operations_core.crm_contact,operations_core.crm_opportunity,operations_core.work_order,operations_core.work_task,operations_core.work_incident TO commercial_qa;
 GRANT SELECT,INSERT ON operations_core.crm_quote,operations_core.crm_quote_version,operations_core.crm_quote_line,operations_core.quote_acceptance,operations_core.crm_opportunity_history,operations_core.work_order_history,operations_core.work_task_history,operations_core.work_evidence,operations_core.work_review_submission,operations_core.work_review_decision,operations_core.audit_event,operations_core.finance_document,operations_core.finance_payable_decision,operations_core.finance_payment_event,operations_core.finance_cash_movement,operations_core.finance_cash_reconciliation TO commercial_qa;
 GRANT SELECT,INSERT,UPDATE ON operations_core.employee,operations_core.finance_settlement_guard,operations_core.inventory_purchase_guard,operations_core.inventory_position_guard TO commercial_qa;
 GRANT SELECT,INSERT ON operations_core.inventory_item,operations_core.inventory_warehouse,operations_core.inventory_location,operations_core.inventory_purchase,operations_core.inventory_purchase_line,operations_core.inventory_receipt,operations_core.inventory_adjustment,operations_core.inventory_reservation,operations_core.inventory_reservation_release,operations_core.logistics_shipment,operations_core.logistics_shipment_event,operations_core.logistics_delivery_event,operations_core.logistics_return,operations_core.attendance_event,operations_core.management_alert_scan,operations_core.management_alert_observation,operations_core.management_alert_ack TO commercial_qa;
 GRANT SELECT ON operations_core.inventory_active_reservation,operations_core.inventory_kardex TO commercial_qa;
 INSERT INTO operations_core.organization(id,name) VALUES('a','A'),('b','B');
 INSERT INTO operations_core.site(organization_id,id,name) VALUES('a','sa','A'),('b','sb','B');
 INSERT INTO operations_core.membership(organization_id,id,subject,role,organization_wide) VALUES
 ('a','hr','hr','hr',true),('a','emp','employee','employee',true),('a','w','warehouse','warehouse',true),('b','bw','warehouse-b','warehouse',true),('a','f','fin','finance',true),('b','bf','fin-b','finance',true),('a','s','seller','sales',true),('a','o','operator','operations',true),('a','m','manager','manager',true),('b','bs','seller-b','sales',true),('b','bm','manager-b','manager',true);
 SET ROLE commercial_qa;`
 if(nativeMode){native=await startNativeFixture(migrations,seed,auditFailure);pool=native.pool;return}
 db=new PGlite();for(const ddl of migrations)await db.exec(ddl);await db.exec(seed)
 let tail=Promise.resolve()
 pool={connect:async()=>{const previous=tail;let unlock!:()=>void;tail=new Promise<void>(resolve=>{unlock=resolve});await previous
 return {query:<T>(q:string,p?:readonly unknown[])=>{auditFailure(q);return db.query<T>(q,p?[...p]:undefined)},release:async()=>unlock()}}}
},30000)
afterAll(async()=>{await native?.close();await db?.close()})
it('accepted order and purchase to partial receipt, competing reserve, dispatch, delivery, return and reconciliation',async()=>{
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
 const item=await invoke(createInventoryCatalogHandler,'warehouse','POST','kind=items',{sku:'QA-001',name:'Synthetic units',unit:'piece'},201)
 const w=await invoke(createInventoryCatalogHandler,'warehouse','POST','kind=warehouses',{code:'W1',name:'Synthetic warehouse'},201)
 const loc=await invoke(createInventoryCatalogHandler,'warehouse','POST','kind=locations',{code:'L1',name:'Shelf',warehouseId:w.id},201)
 const po=await invoke(createPurchaseHandler,'warehouse','POST','',{purchaseRef:'QA PO',supplierLabel:'Fictional supplier',lines:[{itemId:item.id,unit:'piece',quantityMinor:'12'}]},201)
 const receipt={lineId:po.lines[0].id,locationId:loc.id,unit:'piece',quantityMinor:'10',receiptRef:'QA receipt',confirmed:true}
 const rec=await invoke(createPurchaseHandler,'warehouse','PATCH','id='+po.id,receipt,201)
 expect(rec.purchase.status).toBe('partial')
 await invoke(createPurchaseHandler,'warehouse','PATCH','id='+po.id,receipt,200)
 const pos='id='+item.id+'&locationId='+loc.id
 expect(await invoke(createStockHandler,'operator','GET',pos)).toMatchObject({onHandMinor:'10',availableMinor:'10'})
 const reservation={orderId:order.id,itemId:item.id,locationId:loc.id,unit:'piece',quantityMinor:'7',reservationRef:'QA-res',reason:'Synthetic allocation',confirmed:true}
 // Default: serialized single embedded lease. Opt-in native: explicit two-PID barrier.
 const race=async(inputs:typeof reservation[])=>{
  native?.beginRace()
  let competing:Response[]
  try{competing=await Promise.all(inputs.map(r=>createReservationHandler(deps('warehouse'))(new Request('https://qa.invalid/reserve?siteId=sa',{method:'POST',headers:{origin:'https://qa.invalid','content-type':'application/json'},body:JSON.stringify(r)}))))}
  finally{if(native)expect(native.endRace()).toBe(2)}
  expect(competing.map(r=>r.status).sort()).toEqual([201,409])
  return (await competing.find(r=>r.status===201)!.json()).data
 }
 let reserved=await race([reservation,{...reservation,reservationRef:'QA-res2'}])
 if(native){
  await invoke(createReservationHandler,'warehouse','PATCH','id='+reserved.reservation.id,{reason:'Release for second independent race',confirmed:true})
  reserved=await race([{...reservation,reservationRef:'QA-res4'},{...reservation,reservationRef:'QA-res3'}])
  console.log('Native QA: two independent backend PIDs reached row guard in both contention rounds')
 }
 expect(reserved.stock).toMatchObject({onHandMinor:'10',reservedMinor:'7',availableMinor:'3'})
 await invoke(createStockHandler,'warehouse','POST',pos,{direction:'out',unit:'piece',quantityMinor:'4',adjustmentRef:'QA invalid',reason:'Reserved amount protected',confirmed:true},409)
 const sh=await invoke(createShipmentHandler,'warehouse','POST','',{reservationId:reserved.reservation.id,assigneeMembershipId:'o',shipmentRef:'QA ship',confirmed:true},201)
 const ship='id='+sh.shipment.id
 const dispatch={action:'dispatch',reason:'Synthetic dispatch',confirmed:true}
 await invoke(createShipmentHandler,'operator','PATCH',ship,dispatch,409)
 await invoke(createShipmentHandler,'warehouse','PATCH',ship,{action:'release',reason:'Synthetic dispatch release',confirmed:true})
 failAudit=true
 try{await invoke(createShipmentHandler,'operator','PATCH',ship,dispatch,503)}finally{failAudit=false}
 expect(await invoke(createStockHandler,'operator','GET',pos)).toMatchObject({onHandMinor:'10',reservedMinor:'7',availableMinor:'3'})
 const shipped=await invoke(createShipmentHandler,'operator','PATCH',ship,dispatch)
 expect(shipped.stock).toMatchObject({onHandMinor:'3',reservedMinor:'0',availableMinor:'3'})
 const proof={outcome:'delivered',unit:'piece',quantityMinor:'5',deliveryRef:'QA delivered',evidenceLabel:'Synthetic receiver reference',reason:'Partial delivery',confirmed:true}
 const delivered=await invoke(createDeliveryHandler,'operator','POST',ship,proof,201)
 const missing=await invoke(createDeliveryHandler,'operator','POST',ship,{...proof,outcome:'missing',quantityMinor:'2',deliveryRef:'QA missing',reason:'Synthetic shortage'},201)
 expect(missing.delivery).toMatchObject({status:'completed_with_shortage',dispatchedMinor:'7',deliveredMinor:'5',missingMinor:'2',pendingMinor:'0'})
 const ret={deliveryEventId:missing.event.id,unit:'piece',quantityMinor:'2',returnRef:'QA recovered',reason:'Synthetic receipt back',evidenceLabel:'Synthetic warehouse evidence',confirmed:true,restockable:true}
 const returned=await invoke(createReturnHandler,'warehouse','POST',ship,ret,201)
 expect(returned.stock).toMatchObject({onHandMinor:'5',reservedMinor:'0',availableMinor:'5'})
 await invoke(createReturnHandler,'warehouse','POST',ship,ret,200)
 await invoke(createReturnHandler,'warehouse','POST',ship,{...ret,returnRef:'QA duplicate'},409)
 const r2=await invoke(createReturnHandler,'warehouse','POST',ship,{...ret,deliveryEventId:delivered.event.id,quantityMinor:'1',returnRef:'QA customer return'},201)
 expect(r2.stock).toMatchObject({onHandMinor:'6',availableMinor:'6'})
 const orderSummary=await invoke(createReturnHandler,'operator','GET','orderId='+order.id)
 expect(orderSummary.shipments).toEqual([r2.reconciliation])
 expect(r2.reconciliation).toMatchObject({dispatchedMinor:'7',returnedMinor:'3',netStockOutMinor:'4',deliveredRetainedMinor:'4',unresolvedMissingMinor:'0',pendingMinor:'0'})
 expect(r2.stock.events.map((e:{source_kind:string})=>e.source_kind).sort()).toEqual(['dispatch','receipt','return','return'])
 await invoke(createStockHandler,'warehouse-b','GET',pos,undefined,404,'b')
 await invoke(createReturnHandler,'warehouse-b','GET','orderId='+order.id,undefined,404,'b')
 await invoke(createReturnHandler,'seller','GET','orderId='+order.id,undefined,404)
 const a=await invoke(createReceivablesHandler,'fin','POST','',{orderId:order.id,documentRef:'QA AR',issuedOn:'2026-12-23',dueOn:'2026-12-29'},201)
 const pay=await invoke(createFinancePaymentsHandler,'fin','POST','id='+a.id,{kind:'payment',currency:'CLP',amountMinor:'1200',externalRef:'QA payment',occurredOn:'2026-12-23',reason:'Synthetic payment',confirmed:true},201)
 const cash=await invoke(createCashHandler,'fin','POST','',{direction:'in',currency:'CLP',amountMinor:'1200',statementRef:'QA statement',occurredOn:'2026-12-23',evidenceLabel:'Synthetic bank evidence',confirmed:true},201)
 // cash handler PATCH uses id of the movement, not the settlement record
 await invoke(createCashHandler,'fin','PATCH','id='+cash.id,{eventId:pay.event.id,reason:'Synthetic match',confirmed:true},201)
 await invoke(createPeopleDirectoryHandler,'hr','POST','',{code:'QA-EMP',displayName:'Fictional Employee',membershipId:'emp'},201)
 for(const [i,action] of ['in','break_start','break_end','out'].entries())await invoke(createAttendanceHandler,'employee','POST','',{action,confirmed:true,claimedDeviceAt:null},201,'a','qa-attendance-key-'+i)
 const query='from=2026-12-23&to=2026-12-23'
 // The invoke helper adds an empty query segment; URLSearchParams ignores it.
 const kpi=await invoke(createManagementHandler,'manager','GET',query)
 expect(kpi).toEqual(QA_MANAGEMENT_SNAPSHOT)
 expect(JSON.stringify(kpi)).not.toContain('Fictional')
 await invoke(createManagementHandler,'seller','GET',query,undefined,404)
 const other=await invoke(createManagementHandler,'manager-b','GET',query,undefined,200,'b')
 expect(Object.values(other.operational).every(n=>n===0)).toBe(true);expect(other.finance).toEqual([])
 const prev=await invoke(createManagementHandler,'manager','GET','from=2026-12-22&to=2026-12-22')
 expect(prev.operational).toMatchObject({attendance_in:0,attendance_out:0,active_people:1})
 expect(prev.finance).toEqual([])
})
it('internal threshold observations and read-only approval queue preserve independent domain decisions',async()=>{
 const expense=await invoke(createPayablesHandler,'fin','POST','',{documentRef:'QA pending AP',category:'services',counterpartyLabel:'Fictional provider',currency:'CLP',totalMinor:'500',issuedOn:'2026-12-23',dueOn:'2026-12-29'},201)
 const queue=await invoke(createApprovalQueueHandler,'manager','GET','')
 expect(queue.pending).toMatchObject([{kind:'payable',resource_id:expense.id}])
 await invoke(createApprovalQueueHandler,'fin','GET','',undefined,404)
 const scan=await invoke(createManagementAlertsHandler,'manager','POST','',{scanRef:'QA first scan',thresholds:null},201)
 const id=scan.scan.id;const obs=scan.scan.observations.find((o:{rule:string})=>o.rule==='pending_payables')
 expect(obs).toMatchObject({observed_count:1,threshold:1,triggered:true})
 expect((await invoke(createManagementAlertsHandler,'manager','POST','',{scanRef:'QA first scan',thresholds:null})).replay).toBe(true)
 await invoke(createManagementAlertsHandler,'manager','POST','',{scanRef:'QA first scan',thresholds:{blocked_orders:1,pending_payables:2,unresolved_shortages:1,fully_reserved_positions:1}},409)
 await invoke(createManagementAlertsHandler,'fin','POST','',{scanRef:'QA unauthorized',thresholds:null},404)
 await invoke(createManagementAlertsHandler,'manager','PATCH','id='+id,{rule:'blocked_orders',reason:'No triggered alert'},409)
 const ack=await invoke(createManagementAlertsHandler,'manager','PATCH','id='+id,{rule:'pending_payables',reason:'Review registered'})
 expect(ack.scan.observations.find((o:{rule:string})=>o.rule==='pending_payables')).toMatchObject({acknowledged_by:'manager',triggered:true})
 // Acknowledging an alert must not approve an expense.
 expect((await invoke(createApprovalQueueHandler,'manager','GET','')).pending).toHaveLength(1)
 await invoke(createPayablesHandler,'fin','PATCH','id='+expense.id,{decision:'approved',reason:'Not independent'},404)
 await invoke(createPayablesHandler,'manager','PATCH','id='+expense.id,{decision:'approved',reason:'Independent approval'})
 const after=await invoke(createApprovalQueueHandler,'manager','GET','')
 expect(after.pending).toEqual([]);expect(after.history).toMatchObject([{kind:'payable',resource_id:expense.id,decision:'approved',decided_by:'manager'}])
 const next=await invoke(createManagementAlertsHandler,'manager','POST','',{scanRef:'QA second scan',thresholds:null},201)
 expect(next.scan.observations.find((o:{rule:string})=>o.rule==='pending_payables')).toMatchObject({observed_count:0,triggered:false})
 await invoke(createManagementAlertsHandler,'manager-b','GET','id='+id,undefined,404,'b')
})
it.skipIf(nativeMode)('all-migration recovery restores cross-domain KPIs, alerts and approval history with tenant isolation',async()=>{
 const originalPool=pool
 const q='from=2026-12-23&to=2026-12-23'
 const expected=await invoke(createManagementHandler,'manager','GET',q)
 const expectedQueue=await invoke(createApprovalQueueHandler,'manager','GET','')
 const expectedAlerts=await invoke(createManagementAlertsHandler,'manager','GET','')
 const schemas=(await db.query<{relname:string;relkind:string;relrowsecurity:boolean;relforcerowsecurity:boolean;reloptions:string[]|null}>(`SELECT c.relname,c.relkind,c.relrowsecurity,c.relforcerowsecurity,c.reloptions FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='operations_core' AND c.relkind IN ('r','p','v','m')`)).rows
 expect(schemas.filter(s=>s.relkind==='r'||s.relkind==='p').length).toBeGreaterThan(40)
 expect(schemas.every(s=>s.relkind==='v'?s.reloptions?.includes('security_invoker=true'):s.relkind!=='m'&&s.relrowsecurity&&s.relforcerowsecurity)).toBe(true)
 const archive=await db.dumpDataDir('gzip',true)
 const restored=new PGlite({loadDataDir:archive})
 try{
  await restored.waitReady;await restored.exec('SET ROLE commercial_qa')
  pool={connect:async()=>({query:<T>(sql:string,p?:readonly unknown[])=>restored.query<T>(sql,p?[...p]:undefined),release:async()=>{}})}
  expect(await invoke(createManagementHandler,'manager','GET',q)).toEqual(expected)
  expect(await invoke(createApprovalQueueHandler,'manager','GET','')).toEqual(expectedQueue)
  expect(await invoke(createManagementAlertsHandler,'manager','GET','')).toEqual(expectedAlerts)
  expect((await invoke(createManagementHandler,'manager-b','GET',q,undefined,200,'b')).finance).toEqual([])
  expect((await restored.query('SELECT source_id FROM operations_core.inventory_kardex')).rows).toEqual([])
  expect((await restored.query('SELECT id FROM operations_core.inventory_active_reservation')).rows).toEqual([])
  expect((await restored.query('SELECT id FROM operations_core.attendance_event')).rows).toEqual([])
 }finally{pool=originalPool;await restored.close()}
},30000)
