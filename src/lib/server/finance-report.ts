import {ApiFault,apiError,apiSuccess,authorizedApi,type ApiDependencies} from './core-api'
import {domainFault} from './crm-input'
import {documentScope} from './finance-documents'
import {cashRange} from './finance-cash'
import type {SqlExecutor} from './tenant-transaction'
export type FinanceTotals={currency:string;receivable_minor:string;receivable_settled_minor:string;receivable_due_minor:string;receivable_overdue_minor:string;payable_minor:string;payable_settled_minor:string;payable_due_minor:string;payable_overdue_minor:string;pending_payable_minor:string;rejected_payable_minor:string;cash_in_minor:string;cash_out_minor:string;cash_net_minor:string;unmatched_cash_minor:string;unmatched_event_minor:string}
export async function financialTotals(sql:SqlExecutor,org:string,site:string,from:string,to:string):Promise<FinanceTotals[]>{
 // Operational report, not a financial statement: current approval, recorded civil-date cutoff.
 // One statement: consistent cash, obligation and settlement snapshots, grouped by currency.
 return (await sql.query<FinanceTotals>(`WITH docs AS (
 SELECT d.id,d.kind,d.currency,d.total_minor,d.due_on,coalesce(a.decision,d.status) AS approval,
 coalesce((SELECT sum(CASE WHEN p.kind='payment' THEN p.amount_minor ELSE -p.amount_minor END)
 FROM operations_core.finance_payment_event p WHERE p.organization_id=d.organization_id AND p.document_id=d.id AND p.occurred_on<=$4::date),0) AS settled
 FROM operations_core.finance_document d LEFT JOIN operations_core.finance_payable_decision a ON a.organization_id=d.organization_id AND a.document_id=d.id
 WHERE d.organization_id=$1 AND d.site_id=$2 AND d.issued_on<=$4::date
 ),obligations AS (
 SELECT currency,
 coalesce(sum(total_minor) FILTER(WHERE kind='receivable' AND approval='approved'),0) AS ar,
 coalesce(sum(settled) FILTER(WHERE kind='receivable' AND approval='approved'),0) AS ar_settled,
 coalesce(sum(total_minor-settled) FILTER(WHERE kind='receivable' AND approval='approved' AND due_on<$4::date),0) AS ar_overdue,
 coalesce(sum(total_minor) FILTER(WHERE kind='payable' AND approval='approved'),0) AS ap,
 coalesce(sum(settled) FILTER(WHERE kind='payable' AND approval='approved'),0) AS ap_settled,
 coalesce(sum(total_minor-settled) FILTER(WHERE kind='payable' AND approval='approved' AND due_on<$4::date),0) AS ap_overdue,
 coalesce(sum(total_minor) FILTER(WHERE kind='payable' AND approval='pending'),0) AS pending,
 coalesce(sum(total_minor) FILTER(WHERE kind='payable' AND approval='rejected'),0) AS rejected
 FROM docs GROUP BY currency
 ),cash AS (
 SELECT m.currency,
 coalesce(sum(m.amount_minor) FILTER(WHERE m.direction='in'),0) AS cash_in,
 coalesce(sum(m.amount_minor) FILTER(WHERE m.direction='out'),0) AS cash_out,
 coalesce(sum(m.amount_minor) FILTER(WHERE r.event_id IS NULL),0) AS unmatched_cash
 FROM operations_core.finance_cash_movement m LEFT JOIN operations_core.finance_cash_reconciliation r ON r.organization_id=m.organization_id AND r.movement_id=m.id
 WHERE m.organization_id=$1 AND m.site_id=$2 AND m.occurred_on BETWEEN $3::date AND $4::date GROUP BY m.currency
 ),events AS (
 SELECT p.currency,coalesce(sum(p.amount_minor) FILTER(WHERE r.movement_id IS NULL),0) AS unmatched_event
 FROM operations_core.finance_payment_event p LEFT JOIN operations_core.finance_cash_reconciliation r ON r.organization_id=p.organization_id AND r.event_id=p.id
 WHERE p.organization_id=$1 AND p.site_id=$2 AND p.occurred_on BETWEEN $3::date AND $4::date GROUP BY p.currency
 ),currencies AS (SELECT currency FROM obligations UNION SELECT currency FROM cash UNION SELECT currency FROM events)
 SELECT c.currency,coalesce(o.ar,0)::text AS receivable_minor,coalesce(o.ar_settled,0)::text AS receivable_settled_minor,
 coalesce(o.ar-o.ar_settled,0)::text AS receivable_due_minor,coalesce(o.ar_overdue,0)::text AS receivable_overdue_minor,
 coalesce(o.ap,0)::text AS payable_minor,coalesce(o.ap_settled,0)::text AS payable_settled_minor,
 coalesce(o.ap-o.ap_settled,0)::text AS payable_due_minor,coalesce(o.ap_overdue,0)::text AS payable_overdue_minor,
 coalesce(o.pending,0)::text AS pending_payable_minor,coalesce(o.rejected,0)::text AS rejected_payable_minor,
 coalesce(m.cash_in,0)::text AS cash_in_minor,coalesce(m.cash_out,0)::text AS cash_out_minor,coalesce(m.cash_in-m.cash_out,0)::text AS cash_net_minor,
 coalesce(m.unmatched_cash,0)::text AS unmatched_cash_minor,coalesce(e.unmatched_event,0)::text AS unmatched_event_minor
 FROM currencies c LEFT JOIN obligations o USING(currency) LEFT JOIN cash m USING(currency) LEFT JOIN events e USING(currency) ORDER BY c.currency`,[org,site,from,to])).rows
}
export function createFinanceReportHandler(deps:ApiDependencies){
 return async(request:Request):Promise<Response>=>{
  if(request.method!=='GET')return apiError(405)
  try{
   const {siteId,id,q}=documentScope(request,['from','to']);if(id)throw new ApiFault(400)
   const {from,to}=cashRange(q)
   return apiSuccess(await authorizedApi(request,{action:'finance:read',siteId},deps,async(sql,ctx)=>({
    from,to,basis:'operational; current approval/match status; obligations issued and settlements occurred through cutoff; cash within range; not bank verified',
    totals:await financialTotals(sql,ctx.organizationId,siteId,from,to)
   })))
  }catch(e){return domainFault(e)}
 }
}
