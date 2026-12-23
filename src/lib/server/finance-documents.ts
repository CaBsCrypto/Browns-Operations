import {randomUUID} from 'node:crypto'
import {ApiFault,apiError,apiSuccess,authorizedApi,readJsonObject,validId,type ApiDependencies} from './core-api'
import {requireSameOrigin,exactFields,plainText,normalizedKey,auditDomain,domainFault} from './crm-input'
import {money,MoneyError} from '../finance/money'
type Deps=ApiDependencies&{allowedOrigin:string}
export type FinanceDocument={id:string;kind:'receivable'|'payable';order_id:string|null;document_ref:string;currency:string;total_minor:string;issued_on:string;due_on:string;category:string|null;counterparty_label:string|null;status:'approved'|'pending'|'rejected';created_by:string}
export const DOCUMENT_COLUMNS='id,kind,order_id,document_ref,currency,total_minor::text,issued_on::text,due_on::text,category,counterparty_label,status,created_by'
export function documentView(r:FinanceDocument){
 return {id:r.id,kind:r.kind,orderId:r.order_id,documentRef:r.document_ref,currency:r.currency,totalMinor:r.total_minor,issuedOn:r.issued_on,dueOn:r.due_on,category:r.category,counterpartyLabel:r.counterparty_label,approval:r.status,createdBy:r.created_by}
}
export function civilDate(input:unknown):string{
 if(typeof input!=='string'||input.length!==10||!/^\d{4}-\d{2}-\d{2}$/.test(input)||input.startsWith('0000')||!Number.isFinite(Date.parse(input+'T00:00:00Z'))||new Date(input+'T00:00:00Z').toISOString().slice(0,10)!==input)throw new ApiFault(400)
 return input
}
export function documentDates(input:Record<string,unknown>){
 const issuedOn=civilDate(input.issuedOn),dueOn=civilDate(input.dueOn)
 if(dueOn<issuedOn)throw new ApiFault(400)
 return {issuedOn,dueOn}
}
export function documentScope(request:Request,extra:readonly string[]=[]){
 const q=new URL(request.url).searchParams,siteId=q.get('siteId'),id=q.get('id')
 for(const k of q.keys())if(!['siteId','id',...extra].includes(k)||q.getAll(k).length!==1)throw new ApiFault(400)
 if(!siteId||!validId(siteId)||(id!==null&&!validId(id)))throw new ApiFault(400)
 return {q,siteId,id}
}
export function createReceivablesHandler(deps:Deps){
 return async(request:Request):Promise<Response>=>{
  if(!['GET','POST'].includes(request.method))return apiError(405)
  try{
   const {siteId,id,q}=documentScope(request,['orderId','dueThrough'])
   const orderFilter=q.get('orderId'),dueThrough=q.get('dueThrough')
   if(orderFilter!==null&&!validId(orderFilter))throw new ApiFault(400)
   if(dueThrough!==null)civilDate(dueThrough)
   if(request.method==='GET'){
    if(id&&(orderFilter||dueThrough))throw new ApiFault(400)
    return apiSuccess(await authorizedApi(request,{action:'finance:read',siteId},deps,async(sql,ctx)=>{
     const rows=(await sql.query<FinanceDocument>(`SELECT ${DOCUMENT_COLUMNS} FROM operations_core.finance_document
      WHERE organization_id=$1 AND site_id=$2 AND kind='receivable' AND ($3::text IS NULL OR id=$3) AND ($4::text IS NULL OR order_id=$4)
      AND ($5::date IS NULL OR due_on<=$5::date) ORDER BY due_on,id LIMIT 200`,[ctx.organizationId,siteId,id,orderFilter,dueThrough])).rows
     if(id&&!rows.length)throw new ApiFault(404)
     return {documents:rows.map(documentView)}
    }))
   }
   if(id||orderFilter||dueThrough)throw new ApiFault(400)
   requireSameOrigin(request,deps.allowedOrigin)
   const input=await readJsonObject(request)
   exactFields(input,['orderId','documentRef','issuedOn','dueOn'])
   const {orderId}=input
   if(typeof orderId!=='string'||!validId(orderId))throw new ApiFault(400)
   const docRef=plainText(input.documentRef),{issuedOn,dueOn}=documentDates(input)
   const reference=normalizedKey(docRef)
   return apiSuccess(await authorizedApi(request,{action:'finance:write',siteId},deps,async(sql,ctx)=>{
    const org=ctx.organizationId
    const order=(await sql.query<{currency:string;total_minor:string}>(`SELECT w.currency,w.total_minor::text FROM operations_core.work_order w
    WHERE w.organization_id=$1 AND w.site_id=$2 AND w.id=$3 AND EXISTS(SELECT 1 FROM operations_core.quote_acceptance a WHERE a.organization_id=w.organization_id AND a.order_id=w.id) FOR UPDATE OF w`,[org,siteId,orderId])).rows[0]
    if(!order)throw new ApiFault(404)
    let total;try{total=money(order.currency,order.total_minor)}catch(error){if(error instanceof MoneyError)throw new ApiFault(409);throw error}
    if(total.minor==='0')throw new ApiFault(409)
    const record=(await sql.query<FinanceDocument>(`INSERT INTO operations_core.finance_document(organization_id,id,site_id,kind,order_id,document_ref,reference_key,currency,total_minor,issued_on,due_on,status,created_by)
    VALUES($1,$2,$3,'receivable',$4,$5,$6,$7,$8::bigint,$9::date,$10::date,'approved',$11) RETURNING ${DOCUMENT_COLUMNS}`,[org,randomUUID(),siteId,orderId,docRef,reference,total.currency,total.minor,issuedOn,dueOn,ctx.subject])).rows[0]
    await auditDomain(sql,org,ctx.subject,'finance:write','finance_receivable',record.id)
    return documentView(record)
   }),201)
  }catch(error){return domainFault(error)}
 }
}
