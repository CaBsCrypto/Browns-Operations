import {ApiFault,apiError,apiSuccess,authorizedApi,type ApiDependencies} from './core-api'
import {domainFault} from './crm-input'
import {documentScope} from './finance-documents'
import {cashRange} from './finance-cash'
import {financialTotals} from './finance-report'
import type {SqlExecutor} from './tenant-transaction'
export type OperationalKPIs={active_people:number;attendance_in:number;attendance_out:number;break_start:number;break_end:number;opportunities_open:number;opportunities_won:number;orders_open:number;orders_closed:number;orders_blocked:number;positions_on_hand:number;positions_reserved:number;shipments_dispatched:number;shipments_pending_delivery:number;shipments_unresolved_shortage:number}
export async function managementKPIs(sql:SqlExecutor,org:string,site:string,from:string,to:string){
 const operational=(await sql.query<OperationalKPIs>(`WITH marks AS (
 SELECT action FROM operations_core.attendance_event WHERE organization_id=$1 AND site_id=$2 AND received_at>=($3::date::timestamp AT TIME ZONE 'UTC') AND received_at<(($4::date+1)::timestamp AT TIME ZONE 'UTC')
 ),opportunities AS (SELECT stage FROM operations_core.crm_opportunity WHERE organization_id=$1 AND site_id=$2),
 orders AS (SELECT status FROM operations_core.work_order WHERE organization_id=$1 AND site_id=$2),
 positions AS (SELECT item_id,location_id,unit,sum(CASE WHEN direction='in' THEN quantity_minor ELSE -quantity_minor END) AS balance FROM operations_core.inventory_kardex WHERE organization_id=$1 AND site_id=$2 GROUP BY item_id,location_id,unit),
 reserved AS (SELECT DISTINCT item_id,location_id FROM operations_core.inventory_active_reservation WHERE organization_id=$1 AND site_id=$2),
 shipments AS (
 SELECT s.id,r.quantity_minor,
 coalesce((SELECT sum(d.quantity_minor) FROM operations_core.logistics_delivery_event d WHERE d.organization_id=s.organization_id AND d.shipment_id=s.id),0) AS accounted,
 coalesce((SELECT sum(d.quantity_minor) FROM operations_core.logistics_delivery_event d WHERE d.organization_id=s.organization_id AND d.shipment_id=s.id AND d.outcome='missing'),0) AS missing,
 coalesce((SELECT sum(t.quantity_minor) FROM operations_core.logistics_return t JOIN operations_core.logistics_delivery_event d ON d.organization_id=t.organization_id AND d.id=t.delivery_event_id WHERE t.organization_id=s.organization_id AND t.shipment_id=s.id AND d.outcome='missing'),0) AS recovered
 FROM operations_core.logistics_shipment s JOIN operations_core.inventory_reservation r ON r.organization_id=s.organization_id AND r.id=s.reservation_id
 WHERE s.organization_id=$1 AND s.site_id=$2 AND EXISTS(SELECT 1 FROM operations_core.logistics_shipment_event e WHERE e.organization_id=s.organization_id AND e.shipment_id=s.id AND e.event_kind='dispatch'))
 SELECT
 (SELECT count(*)::int FROM operations_core.employee WHERE organization_id=$1 AND site_id=$2 AND active) AS active_people,
 (SELECT count(*)::int FROM marks WHERE action='in') AS attendance_in,(SELECT count(*)::int FROM marks WHERE action='out') AS attendance_out,
 (SELECT count(*)::int FROM marks WHERE action='break_start') AS break_start,(SELECT count(*)::int FROM marks WHERE action='break_end') AS break_end,
 (SELECT count(*)::int FROM opportunities WHERE stage NOT IN ('won','lost')) AS opportunities_open,(SELECT count(*)::int FROM opportunities WHERE stage='won') AS opportunities_won,
 (SELECT count(*)::int FROM orders WHERE status<>'closed') AS orders_open,(SELECT count(*)::int FROM orders WHERE status='closed') AS orders_closed,
 (SELECT count(*)::int FROM orders WHERE status='blocked') AS orders_blocked,
 (SELECT count(*)::int FROM positions WHERE balance>0) AS positions_on_hand,(SELECT count(*)::int FROM reserved) AS positions_reserved,
 (SELECT count(*)::int FROM shipments) AS shipments_dispatched,(SELECT count(*)::int FROM shipments WHERE accounted<quantity_minor) AS shipments_pending_delivery,
 (SELECT count(*)::int FROM shipments WHERE missing>recovered) AS shipments_unresolved_shortage`,[org,site,from,to])).rows[0]
 const finance=(await financialTotals(sql,org,site,from,to)).map(r=>({currency:r.currency,receivableDueMinor:r.receivable_due_minor,payableDueMinor:r.payable_due_minor,pendingPayableMinor:r.pending_payable_minor,cashNetMinor:r.cash_net_minor,unmatchedCashMinor:r.unmatched_cash_minor,unmatchedEventMinor:r.unmatched_event_minor}))
 return {siteId:site,from,to,operational,finance,basis:'Attendance UTC received dates; financial civil dates and current approvals; other counts current. Separate source snapshots, no payroll or personal details.'}
}
export function createManagementHandler(deps:ApiDependencies){
 return async(request:Request):Promise<Response>=>{
  if(request.method!=='GET')return apiError(405)
  try{
   const {siteId,id,q}=documentScope(request,['from','to']);if(id)throw new ApiFault(400)
   const {from,to}=cashRange(q)
   return apiSuccess(await authorizedApi(request,{action:'management:aggregate',siteId},deps,(sql,ctx)=>managementKPIs(sql,ctx.organizationId,siteId,from,to)))
  }catch(e){return domainFault(e)}
 }
}
