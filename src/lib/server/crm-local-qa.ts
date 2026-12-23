// Synthetic-only local dev fixture. Shared in this server process, reset on
// restart: no external DSN, credentials, disk file or actual customer's data.
import {PGlite} from '@electric-sql/pglite'
import {readdir,readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {apiError,type ApiDependencies} from './core-api'
import {createPipelineHandler} from './crm-pipeline'
import {createQuoteHandler} from './crm-quotes'
import {createQuoteAcceptanceHandler} from './quote-acceptance'
import {createWorkPlanningHandler} from './work-planning'
import {createInventoryCatalogHandler} from './inventory-catalog'
import {createPurchaseHandler} from './inventory-purchases'
import {createStockHandler} from './inventory-stock'
import {createReservationHandler} from './inventory-reservation'
import {createShipmentHandler} from './logistics-shipment'
import {createDeliveryHandler} from './logistics-delivery'
import {createReturnHandler} from './logistics-returns'
import {createReceivablesHandler} from './finance-documents'
import {createPayablesHandler} from './finance-payables'
import {createFinancePaymentsHandler} from './finance-payments'
import {createCashHandler} from './finance-cash'
import {createFinanceReportHandler} from './finance-report'
import {createManagementHandler} from './management-kpis'
import {createManagementAlertsHandler,createApprovalQueueHandler} from './management-alerts'
import {createTotemQaAdapter} from './totem-qa-adapter'
import {allowLocalManagementQA} from './management-local-qa'

const FIXTURE_ORIGIN='https://crm-qa.invalid'
export function allowLocalCrmQA(request:Request,mode:string|undefined,enabled:string|undefined){
 if(!allowLocalManagementQA(request,mode,enabled))return false
 // Browser POST/PATCH must carry this exact loopback Origin. Never accept
 // a client-supplied role/tenant or relax the domain's HTTPS origin requirement.
 return request.method==='GET'||(['POST','PATCH'].includes(request.method)&&
  request.headers.get('origin')==='http://'+request.headers.get('host')&&
  request.headers.get('sec-fetch-site')!=='cross-site')
}
export async function createLocalCrmFixture(){
 const db=new PGlite()
 try{
  const dir=join(process.cwd(),'db','migrations')
  for(const file of (await readdir(dir)).filter(n=>n.endsWith('.sql')).sort())await db.exec(await readFile(join(dir,file),'utf8'))
  await db.exec(`CREATE ROLE crm_local_qa NOLOGIN NOSUPERUSER NOBYPASSRLS;
   GRANT USAGE ON SCHEMA operations_core TO crm_local_qa;
   GRANT SELECT,UPDATE ON operations_core.organization,operations_core.site,operations_core.membership TO crm_local_qa;
   GRANT SELECT ON operations_core.membership_site TO crm_local_qa;
   GRANT SELECT,UPDATE ON operations_core.crm_account,operations_core.crm_contact TO crm_local_qa;
   GRANT SELECT,INSERT,UPDATE ON operations_core.crm_opportunity TO crm_local_qa;
   GRANT SELECT,INSERT ON operations_core.crm_opportunity_history,operations_core.audit_event TO crm_local_qa;
   GRANT SELECT,INSERT ON operations_core.crm_quote,operations_core.crm_quote_version,operations_core.crm_quote_line,operations_core.work_order,operations_core.quote_acceptance,operations_core.work_order_history TO crm_local_qa;
   GRANT SELECT ON operations_core.work_task TO crm_local_qa;
   GRANT UPDATE ON operations_core.work_order TO crm_local_qa;
   GRANT SELECT,INSERT ON operations_core.inventory_item,operations_core.inventory_warehouse,operations_core.inventory_location,operations_core.inventory_purchase,operations_core.inventory_purchase_line,operations_core.inventory_receipt,operations_core.inventory_adjustment,operations_core.inventory_reservation,operations_core.inventory_reservation_release,operations_core.logistics_shipment,operations_core.logistics_shipment_event,operations_core.logistics_delivery_event,operations_core.logistics_return TO crm_local_qa;
   GRANT SELECT,INSERT,UPDATE ON operations_core.inventory_purchase_guard,operations_core.inventory_position_guard TO crm_local_qa;
   GRANT SELECT ON operations_core.inventory_kardex,operations_core.inventory_active_reservation TO crm_local_qa;
   GRANT SELECT,INSERT ON operations_core.finance_document,operations_core.finance_payable_decision,operations_core.finance_payment_event,operations_core.finance_cash_movement,operations_core.finance_cash_reconciliation TO crm_local_qa;
   GRANT SELECT,INSERT,UPDATE ON operations_core.finance_settlement_guard TO crm_local_qa;
   GRANT SELECT ON operations_core.employee,operations_core.attendance_event,operations_core.work_review_submission,operations_core.work_review_decision,operations_core.management_alert_scan,operations_core.management_alert_observation,operations_core.management_alert_ack TO crm_local_qa;
   GRANT UPDATE ON operations_core.employee TO crm_local_qa;
   GRANT INSERT ON operations_core.attendance_event TO crm_local_qa;
   INSERT INTO operations_core.organization(id,name) VALUES ('qa','Synthetic CRM'),('other','Other synthetic tenant');
   INSERT INTO operations_core.site(organization_id,id,name) VALUES ('qa','sa','Synthetic A'),('other','sb','Synthetic B');
   INSERT INTO operations_core.membership(organization_id,id,subject,role,organization_wide) VALUES ('qa','seller','qa-sales','sales',true),('qa','warehouse-member','qa-warehouse','warehouse',true),('qa','operator','qa-operations','operations',true),('qa','finance-member','qa-finance','finance',true),('qa','manager-member','qa-manager','manager',true),('qa','m1','fixture-qa-1001','employee',true),('qa','m2','fixture-qa-1002','employee',true),('other','m3','fixture-other','employee',true),('other','other-seller','other-sales','sales',true);
   INSERT INTO operations_core.employee(organization_id,id,site_id,employee_code,display_name,membership_id) VALUES ('qa','qa-1001','sa','QA1','Persona QA 01','m1'),('qa','qa-1002','sa','QA2','Persona QA 02','m2'),('other','qa-1003','sb','QA3','Otra organización ficticia','m3');
   INSERT INTO operations_core.crm_account(organization_id,id,site_id,name,name_key) VALUES ('qa','account','sa','Fictional account','fictional account'),('other','other-account','sb','Other fixture','other fixture');
   INSERT INTO operations_core.inventory_item(organization_id,id,site_id,sku,sku_key,name,unit,created_by) VALUES ('qa','qa-item','sa','QA-ITEM','qa-item','Producto ficticio','piece','qa-warehouse');
   INSERT INTO operations_core.inventory_warehouse(organization_id,id,site_id,code,code_key,name,created_by) VALUES ('qa','qa-warehouse','sa','QA-W','qa-w','Bodega ficticia','qa-warehouse');
   INSERT INTO operations_core.inventory_location(organization_id,id,site_id,warehouse_id,code,code_key,name,created_by) VALUES ('qa','qa-location','sa','qa-warehouse','QA-L','qa-l','Ubicación ficticia','qa-warehouse');
   SET ROLE crm_local_qa;`)
 }catch(e){await db.close();throw e}
 let tail=Promise.resolve(),poisoned=false,requestCount=0
 const deps:ApiDependencies={sessions:{readVerifiedSession:async()=>({subject:'qa-sales',activeOrganizationId:'qa',expiresAt:new Date(Date.now()+60_000).toISOString(),revoked:false})},
 pool:{connect:async()=>{const previous=tail;let unlock!:()=>void;tail=new Promise<void>(resolve=>{unlock=resolve});await previous
  if(poisoned){unlock();throw Error('Fixture requires restart')}
  return {query:<T>(sql:string,params?:readonly unknown[])=>db.query<T>(sql,params?[...params]:undefined),release:async(discard:boolean)=>{if(discard)poisoned=true;unlock()}}
 }}}
 const totem=createTotemQaAdapter(deps.pool)
 const domain={...deps,allowedOrigin:FIXTURE_ORIGIN}
 // Fixed synthetic actors per route, never a client-supplied role or identity.
 const asActor=(subject:'qa-warehouse'|'qa-operations'|'qa-finance'|'qa-manager')=>({...domain,sessions:{readVerifiedSession:async()=>({subject,activeOrganizationId:'qa',expiresAt:new Date(Date.now()+60_000).toISOString(),revoked:false})}})
 const warehouse=asActor('qa-warehouse'),operator=asActor('qa-operations'),finance=asActor('qa-finance'),manager=asActor('qa-manager')
 const handlers={pipeline:createPipelineHandler(domain),quote:createQuoteHandler(domain),acceptance:createQuoteAcceptanceHandler(domain),orders:createWorkPlanningHandler(domain),
  catalog:createInventoryCatalogHandler(warehouse),purchase:createPurchaseHandler(warehouse),stock:createStockHandler(warehouse),reservation:createReservationHandler(warehouse),
  shipment:createShipmentHandler(warehouse),dispatch:createShipmentHandler(operator),delivery:createDeliveryHandler(operator),returns:createReturnHandler(warehouse),
  receivables:createReceivablesHandler(finance),payables:createPayablesHandler(finance),approval:createPayablesHandler(manager),
  payments:createFinancePaymentsHandler(finance),cash:createCashHandler(finance),financeReport:createFinanceReportHandler(finance),
  management:createManagementHandler(manager),alerts:createManagementAlertsHandler(manager),approvalQueue:createApprovalQueueHandler(manager)}

 // Internal adapter called only after the outer request has passed local
 // Origin/forwarding checks. Rebuild the server-authored URL and headers; the
 // original method/body flow through the production domain validation.
 return {
  async handle(request:Request){
   if(++requestCount>200)return apiError(503)
   const source=new URL(request.url)
   if(source.searchParams.getAll('resource').length>1)return apiError(400)
   const resource=source.searchParams.get('resource')??'pipeline'
   if(resource==='totem'){
    if(!['GET','POST'].includes(request.method))return apiError(405)
    if(source.searchParams.getAll('siteId').length!==1)return apiError(400)
    if(source.searchParams.get('siteId')!=='sa')return apiError(404)
    source.searchParams.delete('resource');source.searchParams.delete('siteId')
    const init:RequestInit&{duplex?:'half'}={method:request.method,headers:request.headers}
    if(request.body){init.body=request.body;init.duplex='half'}
    return totem(new Request(source,init))
   }
   if(!Object.prototype.hasOwnProperty.call(handlers,resource))return apiError(400)
   // Orders are read-only here: the synthetic sales actor must not plan work.
   if(resource==='orders'&&request.method!=='GET')return apiError(405)
   if(resource==='dispatch'&&request.method!=='PATCH')return apiError(405)
   if(resource==='approval'&&request.method!=='PATCH')return apiError(405)
   // Shared management endpoints are read-only, including alert snapshots.
   if(['management','alerts','approvalQueue'].includes(resource)&&request.method!=='GET')return apiError(405)
   // Finance cannot approve its own payable; a separate fixed QA manager decides.
   // Route all approval attempts on the finance resource to its real permission check.

   source.searchParams.delete('resource')
   const target=new URL('/'+resource+source.search,FIXTURE_ORIGIN)
   const handler=handlers[resource as keyof typeof handlers]
   const headers=new Headers()
   if(request.method!=='GET'){
    headers.set('origin',FIXTURE_ORIGIN)
    const contentType=request.headers.get('content-type')
    if(contentType)headers.set('content-type',contentType)
    const length=request.headers.get('content-length')
    if(length)headers.set('content-length',length)
    const key=request.headers.get('idempotency-key')
    if(resource==='payments'&&key)headers.set('idempotency-key',key)
   }
   const init:RequestInit&{duplex?:'half'}={method:request.method,headers}
   if(request.body){init.body=request.body;init.duplex='half'}
   return handler(new Request(target,init))
  },
  close:()=>db.close(),
 }
}
type Fixture=Awaited<ReturnType<typeof createLocalCrmFixture>>
let fixture:Promise<Fixture>|undefined
export async function runLocalCrmQA(request:Request,mode:string|undefined,enabled:string|undefined):Promise<Response>{
 if(!allowLocalCrmQA(request,mode,enabled))return apiError(503)
 try{
  fixture??=createLocalCrmFixture()
  return (await fixture).handle(request)
 }catch{return apiError(503)}
}
