import {createHash,randomUUID} from 'node:crypto'
import {ApiFault,apiError,apiSuccess,authorizedApi,readJsonObject,validId,type ApiDependencies} from './core-api'
import {requireSameOrigin,exactFields,plainText,normalizedKey,auditDomain,domainFault} from './crm-input'
import {money,compareMoney,subtractMoney,MoneyError} from '../finance/money'
import {civilDate,documentScope,DOCUMENT_COLUMNS,type FinanceDocument} from './finance-documents'
import type {SqlExecutor} from './tenant-transaction'
type Deps=ApiDependencies&{allowedOrigin:string}
type PaymentRow={id:string;kind:'payment'|'reversal';reverses_id:string|null;currency:string;amount_minor:string;external_ref:string;occurred_on:string;reason:string;recorded_by:string;recorded_at:Date|string;request_digest:string}
const cols='id,kind,reverses_id,currency,amount_minor::text,external_ref,occurred_on::text,reason,recorded_by,recorded_at,request_digest'
const view=(r:PaymentRow)=>({id:r.id,kind:r.kind,reversesId:r.reverses_id,currency:r.currency,amountMinor:r.amount_minor,externalRef:r.external_ref,occurredOn:r.occurred_on,reason:r.reason,recordedBy:r.recorded_by,recordedAt:r.recorded_at})
async function document(sql:SqlExecutor,org:string,site:string,id:string){
 const doc=(await sql.query<FinanceDocument>('SELECT '+DOCUMENT_COLUMNS+' FROM operations_core.finance_document WHERE organization_id=$1 AND site_id=$2 AND id=$3',[org,site,id])).rows[0]
 if(!doc)throw new ApiFault(404)
 const decision=doc.kind==='payable'?(await sql.query<{decision:string}>('SELECT decision FROM operations_core.finance_payable_decision WHERE organization_id=$1 AND document_id=$2',[org,id])).rows[0]?.decision:null
 return {...doc,effectiveStatus:doc.kind==='receivable'?doc.status:decision??doc.status}
}
function balanceView(doc:FinanceDocument,row:{settled:string;invalid:number}|undefined){
 if(!row||row.invalid)throw new ApiFault(409)
 try{
  const total=money(doc.currency,doc.total_minor),settled=money(doc.currency,row.settled),balance=subtractMoney(total,settled)
  return {currency:total.currency,totalMinor:total.minor,settledMinor:settled.minor,balanceMinor:balance.minor}
 }catch(error){if(error instanceof MoneyError)throw new ApiFault(409);throw error}
}
export async function settlementBalance(sql:SqlExecutor,org:string,doc:FinanceDocument){
 const row=(await sql.query<{settled:string;invalid:number}>(`SELECT coalesce(sum(CASE WHEN kind='payment' THEN amount_minor ELSE -amount_minor END),0)::text AS settled,
 count(*) FILTER(WHERE currency<>$3)::int AS invalid FROM operations_core.finance_payment_event WHERE organization_id=$1 AND document_id=$2`,[org,doc.id,doc.currency])).rows[0]
 return balanceView(doc,row)
}
export function createFinancePaymentsHandler(deps:Deps){
 return async(request:Request):Promise<Response>=>{
  if(!['GET','POST'].includes(request.method))return apiError(405)
  try{
   const {siteId,id}=documentScope(request)
   if(!id)throw new ApiFault(400)
   if(request.method==='GET')return apiSuccess(await authorizedApi(request,{action:'finance:read',siteId},deps,async(sql,ctx)=>{
    const doc=await document(sql,ctx.organizationId,siteId,id)
    // Aggregate and bounded history use a single database snapshot.
    const snapshot=(await sql.query<{settled:string;invalid:number;events:PaymentRow[]}>(`WITH relevant AS (
     SELECT ${cols} FROM operations_core.finance_payment_event WHERE organization_id=$1 AND document_id=$2 AND site_id=$3
    ) SELECT (SELECT coalesce(sum(CASE WHEN kind='payment' THEN amount_minor::numeric ELSE -amount_minor::numeric END),0)::text FROM relevant) AS settled,
      (SELECT count(*)::int FROM relevant WHERE currency<>$4) AS invalid,
      (SELECT coalesce(json_agg(e ORDER BY e.recorded_at DESC,e.id),'[]'::json) FROM (SELECT * FROM relevant ORDER BY recorded_at DESC,id LIMIT 100)e) AS events`,
      [ctx.organizationId,id,siteId,doc.currency])).rows[0]
    return {approval:doc.effectiveStatus,balance:balanceView(doc,snapshot),events:snapshot.events.map(view)}
   }))
   requireSameOrigin(request,deps.allowedOrigin)
   const key=request.headers.get('idempotency-key')
   if(!key||key.length<16||key.length>128||!/^[A-Za-z0-9_-]+$/.test(key))throw new ApiFault(400)
   const input=await readJsonObject(request)
   const kind=input.kind
   if(kind!=='payment'&&kind!=='reversal')throw new ApiFault(400)
   exactFields(input,kind==='payment'?['kind','currency','amountMinor','externalRef','occurredOn','reason','confirmed']:['kind','reversesId','externalRef','occurredOn','reason','confirmed'])
   if(input.confirmed!==true)throw new ApiFault(400)
   const externalRef=plainText(input.externalRef),occurredOn=civilDate(input.occurredOn),reason=plainText(input.reason,500,5)
   let amount=undefined
   if(kind==='payment'){
    try{amount=money(input.currency,input.amountMinor)}catch(error){if(error instanceof MoneyError)throw new ApiFault(400);throw error}
    if(amount.minor==='0')throw new ApiFault(400)
   }
   const reversesId=kind==='reversal'?input.reversesId:null
   if(kind==='reversal'&&(typeof reversesId!=='string'||!validId(reversesId)))throw new ApiFault(400)
   const result=await authorizedApi(request,{action:'finance:write',siteId},deps,async(sql,ctx)=>{
    const org=ctx.organizationId,doc=await document(sql,org,siteId,id)
    if(doc.effectiveStatus!=='approved'||occurredOn<doc.issued_on)throw new ApiFault(409)
    // Unique guard row and row lock serialize all settlements for this document.
    await sql.query('INSERT INTO operations_core.finance_settlement_guard(organization_id,document_id,site_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[org,id,siteId])
    if((await sql.query('SELECT document_id FROM operations_core.finance_settlement_guard WHERE organization_id=$1 AND document_id=$2 AND site_id=$3 FOR UPDATE',[org,id,siteId])).rows.length!==1)throw new ApiFault(503)
    const digest=createHash('sha256').update(JSON.stringify([org,siteId,id,ctx.subject,kind,amount??null,reversesId,externalRef,occurredOn,reason])).digest('hex')
    const previous=(await sql.query<PaymentRow>('SELECT '+cols+' FROM operations_core.finance_payment_event WHERE organization_id=$1 AND site_id=$2 AND document_id=$3 AND idempotency_key=$4',[org,siteId,id,key])).rows[0]
    if(previous){
     if(previous.request_digest!==digest)throw new ApiFault(409)
     return {event:view(previous),balance:await settlementBalance(sql,org,doc),replay:true}
    }
    const balance=await settlementBalance(sql,org,doc)
    let value=amount
    if(kind==='payment'){
     if(!value||value.currency!==doc.currency||compareMoney(value,money(balance.currency,balance.balanceMinor))>0)throw new ApiFault(409)
    }else{
     const original=(await sql.query<PaymentRow>('SELECT '+cols+" FROM operations_core.finance_payment_event WHERE organization_id=$1 AND site_id=$2 AND document_id=$3 AND id=$4 AND kind='payment'",[org,siteId,id,reversesId])).rows[0]
     if(!original)throw new ApiFault(404)
     if(occurredOn<original.occurred_on||original.currency!==doc.currency)throw new ApiFault(409)
     if((await sql.query('SELECT id FROM operations_core.finance_payment_event WHERE organization_id=$1 AND reverses_id=$2',[org,reversesId])).rows.length)throw new ApiFault(409)
     value=money(original.currency,original.amount_minor)
     if(compareMoney(value,money(balance.currency,balance.settledMinor))>0)throw new ApiFault(409)
    }
    if(!value)throw new ApiFault(409)
    const event=(await sql.query<PaymentRow>(`INSERT INTO operations_core.finance_payment_event(organization_id,id,document_id,site_id,kind,reverses_id,currency,amount_minor,external_ref,reference_key,occurred_on,reason,idempotency_key,request_digest,recorded_by)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8::bigint,$9,$10,$11::date,$12,$13,$14,$15) RETURNING ${cols}`,
    [org,randomUUID(),id,siteId,kind,reversesId,value.currency,value.minor,externalRef,normalizedKey(externalRef),occurredOn,reason,key,digest,ctx.subject])).rows[0]
    await auditDomain(sql,org,ctx.subject,'finance:write','finance_payment_event',event.id)
    return {event:view(event),balance:await settlementBalance(sql,org,doc),replay:false}
   })
   return apiSuccess(result,result.replay?200:201)
  }catch(error){return domainFault(error)}
 }
}
