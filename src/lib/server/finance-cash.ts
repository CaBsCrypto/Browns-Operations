import {randomUUID} from 'node:crypto'
import {ApiFault,apiError,apiSuccess,authorizedApi,readJsonObject,validId,type ApiDependencies} from './core-api'
import {requireSameOrigin,exactFields,plainText,normalizedKey,auditDomain,domainFault} from './crm-input'
import {money,MoneyError} from '../finance/money'
import {civilDate,documentScope} from './finance-documents'
import type {SqlExecutor} from './tenant-transaction'
type Deps=ApiDependencies&{allowedOrigin:string}
type Movement={id:string;direction:'in'|'out';currency:string;amount_minor:string;statement_ref:string;occurred_on:string;evidence_label:string;confirmed_by:string;confirmed_at:Date|string}
const columns='id,direction,currency,amount_minor::text,statement_ref,occurred_on::text,evidence_label,confirmed_by,confirmed_at'
const view=(m:Movement)=>({id:m.id,direction:m.direction,currency:m.currency,amountMinor:m.amount_minor,statementRef:m.statement_ref,occurredOn:m.occurred_on,evidenceLabel:m.evidence_label,confirmedBy:m.confirmed_by,confirmedAt:m.confirmed_at})
// Same snapshot for currency totals, differences and bounded detail; cash only from independent confirmed records.
export async function cashSnapshot(sql:SqlExecutor,org:string,site:string,from:string,to:string){
 const r=(await sql.query<{totals:unknown;movements:unknown;unmatched_events:unknown}>(`WITH cash AS (
 SELECT m.*,r.event_id,r.matched_by FROM operations_core.finance_cash_movement m LEFT JOIN operations_core.finance_cash_reconciliation r
 ON r.organization_id=m.organization_id AND r.movement_id=m.id
 WHERE m.organization_id=$1 AND m.site_id=$2 AND m.occurred_on BETWEEN $3::date AND $4::date
 ),events AS (
 SELECT p.id,p.currency,p.amount_minor,p.occurred_on,p.kind,d.kind AS document_kind,r.movement_id
 FROM operations_core.finance_payment_event p JOIN operations_core.finance_document d ON d.organization_id=p.organization_id AND d.id=p.document_id
 LEFT JOIN operations_core.finance_cash_reconciliation r ON r.organization_id=p.organization_id AND r.event_id=p.id
 WHERE p.organization_id=$1 AND p.site_id=$2 AND p.occurred_on BETWEEN $3::date AND $4::date
 ),currencies AS (SELECT currency FROM cash UNION SELECT currency FROM events),
 totals AS (SELECT c.currency,
 (SELECT coalesce(sum(amount_minor),0)::text FROM cash WHERE currency=c.currency AND direction='in') AS cash_in_minor,
 (SELECT coalesce(sum(amount_minor),0)::text FROM cash WHERE currency=c.currency AND direction='out') AS cash_out_minor,
 (SELECT coalesce(sum(CASE WHEN direction='in' THEN amount_minor ELSE -amount_minor END),0)::text FROM cash WHERE currency=c.currency) AS cash_net_minor,
 (SELECT coalesce(sum(amount_minor),0)::text FROM cash WHERE currency=c.currency AND event_id IS NULL) AS unmatched_cash_minor,
 (SELECT count(*)::int FROM cash WHERE currency=c.currency AND event_id IS NULL) AS unmatched_cash_count,
 (SELECT coalesce(sum(amount_minor),0)::text FROM events WHERE currency=c.currency AND movement_id IS NULL) AS unmatched_event_minor,
 (SELECT count(*)::int FROM events WHERE currency=c.currency AND movement_id IS NULL) AS unmatched_event_count FROM currencies c)
 SELECT (SELECT coalesce(json_agg(t ORDER BY currency),'[]'::json) FROM totals t) AS totals,
 (SELECT coalesce(json_agg(m),'[]'::json) FROM (SELECT id,direction,currency,amount_minor::text,statement_ref,occurred_on::text,event_id,matched_by FROM cash ORDER BY occurred_on,id LIMIT 200)m) AS movements,
 (SELECT coalesce(json_agg(e),'[]'::json) FROM (SELECT id,currency,amount_minor::text,occurred_on::text,kind,document_kind FROM events WHERE movement_id IS NULL ORDER BY occurred_on,id LIMIT 200)e) AS unmatched_events`,[org,site,from,to])).rows[0]
 return {from,to,totals:r.totals,movements:r.movements,unmatchedEvents:r.unmatched_events,detailLimit:200,source:'manually confirmed statement records; not bank verified'}
}
export function cashRange(q:URLSearchParams){
 const from=civilDate(q.get('from')),to=civilDate(q.get('to'))
 if(to<from||Date.parse(to)-Date.parse(from)>366*86400000)throw new ApiFault(400)
 return {from,to}
}
export function createCashHandler(deps:Deps){
 return async(request:Request):Promise<Response>=>{
  if(!['GET','POST','PATCH'].includes(request.method))return apiError(405)
  try{
   const {siteId,id,q}=documentScope(request,['from','to'])
   if(request.method==='GET'){
    if(id)throw new ApiFault(400)
    const {from,to}=cashRange(q)
    return apiSuccess(await authorizedApi(request,{action:'finance:read',siteId},deps,(sql,ctx)=>cashSnapshot(sql,ctx.organizationId,siteId,from,to)))
   }
   if(q.has('from')||q.has('to'))throw new ApiFault(400)
   requireSameOrigin(request,deps.allowedOrigin)
   const input=await readJsonObject(request)
   if(request.method==='POST'){
    if(id)throw new ApiFault(400)
    exactFields(input,['direction','currency','amountMinor','statementRef','occurredOn','evidenceLabel','confirmed'])
    if(input.confirmed!==true||!['in','out'].includes(input.direction as string))throw new ApiFault(400)
    let value;try{value=money(input.currency,input.amountMinor)}catch(e){if(e instanceof MoneyError)throw new ApiFault(400);throw e}
    if(value.minor==='0')throw new ApiFault(400)
    const ref=plainText(input.statementRef),date=civilDate(input.occurredOn),label=plainText(input.evidenceLabel,500,5)
    return apiSuccess(await authorizedApi(request,{action:'finance:write',siteId},deps,async(sql,ctx)=>{
     const movement=(await sql.query<Movement>(`INSERT INTO operations_core.finance_cash_movement(organization_id,id,site_id,direction,currency,amount_minor,statement_ref,reference_key,occurred_on,evidence_label,confirmed_by)
     VALUES($1,$2,$3,$4,$5,$6::bigint,$7,$8,$9::date,$10,$11) RETURNING ${columns}`,[ctx.organizationId,randomUUID(),siteId,input.direction,value.currency,value.minor,ref,normalizedKey(ref),date,label,ctx.subject])).rows[0]
     await auditDomain(sql,ctx.organizationId,ctx.subject,'finance:write','finance_cash_movement',movement.id)
     return view(movement)
    }),201)
   }
   if(!id)throw new ApiFault(400)
   exactFields(input,['eventId','reason','confirmed'])
   if(typeof input.eventId!=='string'||!validId(input.eventId)||input.confirmed!==true)throw new ApiFault(400)
   const reason=plainText(input.reason,500,5)
   return apiSuccess(await authorizedApi(request,{action:'finance:write',siteId},deps,async(sql,ctx)=>{
    const org=ctx.organizationId
    const movement=(await sql.query<Movement>('SELECT '+columns+' FROM operations_core.finance_cash_movement WHERE organization_id=$1 AND site_id=$2 AND id=$3',[org,siteId,id])).rows[0]
    const event=(await sql.query<{id:string;document_id:string;currency:string;amount_minor:string;direction:string}>(`SELECT p.id,p.document_id,p.currency,p.amount_minor::text,CASE WHEN (p.kind='payment')=(d.kind='receivable') THEN 'in' ELSE 'out' END AS direction
     FROM operations_core.finance_payment_event p JOIN operations_core.finance_document d ON d.organization_id=p.organization_id AND d.id=p.document_id
     WHERE p.organization_id=$1 AND p.site_id=$2 AND p.id=$3`,[org,siteId,input.eventId])).rows[0]
    if(!movement||!event)throw new ApiFault(404)
    if(movement.currency!==event.currency||movement.amount_minor!==event.amount_minor||movement.direction!==event.direction)throw new ApiFault(409)
    await sql.query('INSERT INTO operations_core.finance_cash_reconciliation(organization_id,movement_id,event_id,document_id,site_id,matched_by,reason) VALUES($1,$2,$3,$4,$5,$6,$7)',[org,id,event.id,event.document_id,siteId,ctx.subject,reason])
    await auditDomain(sql,org,ctx.subject,'finance:write','finance_cash_reconciliation',id)
    return {movementId:id,eventId:event.id,matched:true}
   }),201)
  }catch(e){return domainFault(e)}
 }
}
