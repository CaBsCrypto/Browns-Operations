import {randomUUID} from 'node:crypto'
import {ApiFault,apiError,apiSuccess,authorizedApi,readJsonObject,type ApiDependencies} from './core-api'
import {requireSameOrigin,exactFields,plainText,normalizedKey,auditDomain,domainFault} from './crm-input'
import {money,MoneyError} from '../finance/money'
import {documentScope,documentDates,documentView,civilDate,DOCUMENT_COLUMNS,type FinanceDocument} from './finance-documents'
type Deps=ApiDependencies&{allowedOrigin:string}
const categories=['supplies','services','logistics','facilities','other'] as const
type Decision={decision:'approved'|'rejected';decided_by:string;reason:string;decided_at:Date|string}
type PayableRow=FinanceDocument&{decision:'approved'|'rejected'|null;decided_by:string|null;decision_reason:string|null;decided_at:Date|string|null}
const cols='d.id,d.kind,d.order_id,d.document_ref,d.currency,d.total_minor::text,d.issued_on::text,d.due_on::text,d.category,d.counterparty_label,d.status,d.created_by,v.decision,v.decided_by,v.reason AS decision_reason,v.decided_at'
const view=(r:PayableRow)=>({...documentView({...r,status:r.decision??r.status}),decision:r.decision?{by:r.decided_by,reason:r.decision_reason,at:r.decided_at}:null})
export function createPayablesHandler(deps:Deps){
 return async(request:Request):Promise<Response>=>{
  if(!['GET','POST','PATCH'].includes(request.method))return apiError(405)
  try{
   const {siteId,id,q}=documentScope(request,['review','dueThrough','status'])
   const review=q.get('review'),due=q.get('dueThrough'),status=q.get('status')
   if(review!==null&&review!=='true'||status!==null&&!['pending','approved','rejected'].includes(status))throw new ApiFault(400)
   if(due!==null)civilDate(due)
   if(request.method==='GET'){
    if(id&&(due||status)||review&&status&&status!=='pending')throw new ApiFault(400)
    return apiSuccess(await authorizedApi(request,{action:review?'finance:approve':'finance:read',siteId},deps,async(sql,ctx)=>{
     const rows=(await sql.query<PayableRow>(`SELECT ${cols} FROM operations_core.finance_document d LEFT JOIN operations_core.finance_payable_decision v ON v.organization_id=d.organization_id AND v.document_id=d.id
      WHERE d.organization_id=$1 AND d.site_id=$2 AND d.kind='payable' AND ($3::text IS NULL OR d.id=$3)
      AND ($4::date IS NULL OR d.due_on<=$4::date) AND ($5::text IS NULL OR coalesce(v.decision,d.status)=$5) ORDER BY d.due_on,d.id LIMIT 200`,
      [ctx.organizationId,siteId,id,due,review?'pending':status])).rows
     if(id&&!rows.length)throw new ApiFault(404)
     return {documents:rows.map(view)}
    }))
   }
   if(review||due||status||(request.method==='POST'?id!==null:id===null))throw new ApiFault(400)
   requireSameOrigin(request,deps.allowedOrigin)
   const input=await readJsonObject(request)
   if(request.method==='POST'){
    exactFields(input,['documentRef','category','counterpartyLabel','currency','totalMinor','issuedOn','dueOn'])
    const docRef=plainText(input.documentRef),category=input.category,counterparty=plainText(input.counterpartyLabel)
    if(typeof category!=='string'||!categories.includes(category as typeof categories[number]))throw new ApiFault(400)
    let total;try{total=money(input.currency,input.totalMinor)}catch(error){if(error instanceof MoneyError)throw new ApiFault(400);throw error}
    if(total.minor==='0')throw new ApiFault(400)
    const {issuedOn,dueOn}=documentDates(input)
    return apiSuccess(await authorizedApi(request,{action:'finance:write',siteId},deps,async(sql,ctx)=>{
     const record=(await sql.query<FinanceDocument>(`INSERT INTO operations_core.finance_document(organization_id,id,site_id,kind,document_ref,reference_key,currency,total_minor,issued_on,due_on,category,counterparty_label,status,created_by)
     VALUES($1,$2,$3,'payable',$4,$5,$6,$7::bigint,$8::date,$9::date,$10,$11,'pending',$12) RETURNING ${DOCUMENT_COLUMNS}`,
      [ctx.organizationId,randomUUID(),siteId,docRef,normalizedKey(docRef),total.currency,total.minor,issuedOn,dueOn,category,counterparty,ctx.subject])).rows[0]
     await auditDomain(sql,ctx.organizationId,ctx.subject,'finance:write','finance_payable',record.id)
     return documentView(record)
    }),201)
   }
   exactFields(input,['decision','reason'])
   const decision=input.decision,reason=plainText(input.reason,500,5)
   if(decision!=='approved'&&decision!=='rejected')throw new ApiFault(400)
   return apiSuccess(await authorizedApi(request,{action:'finance:approve',siteId},deps,async(sql,ctx)=>{
    const org=ctx.organizationId
    const row=(await sql.query<FinanceDocument>('SELECT '+DOCUMENT_COLUMNS+" FROM operations_core.finance_document WHERE organization_id=$1 AND site_id=$2 AND id=$3 AND kind='payable'",[org,siteId,id])).rows[0]
    if(!row)throw new ApiFault(404)
    if(row.created_by===ctx.subject)throw new ApiFault(403)
    // Decision is immutable; unique PK arbitrates competing approval/rejection.
    const result=(await sql.query<Decision>('INSERT INTO operations_core.finance_payable_decision(organization_id,document_id,site_id,decision,decided_by,reason) VALUES($1,$2,$3,$4,$5,$6) RETURNING decision,decided_by,reason,decided_at',[org,id,siteId,decision,ctx.subject,reason])).rows[0]
    await auditDomain(sql,org,ctx.subject,'finance:approve','finance_payable',id!)
    return view({...row,decision:result.decision,decided_by:result.decided_by,decision_reason:result.reason,decided_at:result.decided_at})
   }))
  }catch(error){return domainFault(error)}
 }
}
