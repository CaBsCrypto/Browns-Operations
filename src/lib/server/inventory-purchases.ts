import {createHash,randomUUID} from 'node:crypto'
import {ApiFault,apiError,apiSuccess,authorizedApi,readJsonObject,validId,type ApiDependencies} from './core-api'
import {requireSameOrigin,exactFields,plainText,normalizedKey,auditDomain,domainFault} from './crm-input'
import {documentScope} from './finance-documents'
import {quantity,QuantityError,type Unit} from '../inventory/quantity'
import type {SqlExecutor} from './tenant-transaction'
type Deps=ApiDependencies&{allowedOrigin:string}
type Line={id:string;item_id:string;unit:Unit;ordered_minor:string;received_minor:string}
type Receipt={id:string;purchase_id:string;line_id:string;item_id:string;unit:Unit;location_id:string;quantity_minor:string;receipt_ref:string;request_digest:string}
const receiptCols='id,purchase_id,line_id,item_id,unit,location_id,quantity_minor::text,receipt_ref,request_digest'
export function positiveQuantity(unit:unknown,minor:unknown){
 try{const q=quantity(unit,minor);if(q.minor==='0')throw new QuantityError();return q}catch(e){if(e instanceof QuantityError)throw new ApiFault(400);throw e}
}
const receiptView=(r:Receipt)=>({id:r.id,purchaseId:r.purchase_id,lineId:r.line_id,itemId:r.item_id,unit:r.unit,locationId:r.location_id,quantityMinor:r.quantity_minor,receiptRef:r.receipt_ref})
async function purchaseView(sql:SqlExecutor,org:string,site:string,id:string){
 const r=(await sql.query<{id:string;purchase_ref:string;supplier_label:string;lines:Line[]}>(`SELECT p.id,p.purchase_ref,p.supplier_label,(SELECT json_agg(l ORDER BY l.id) FROM (
 SELECT l.id,l.item_id,l.unit,l.ordered_minor::text,coalesce((SELECT sum(r.quantity_minor) FROM operations_core.inventory_receipt r WHERE r.organization_id=l.organization_id AND r.line_id=l.id),0)::text AS received_minor
 FROM operations_core.inventory_purchase_line l WHERE l.organization_id=p.organization_id AND l.purchase_id=p.id)l) AS lines
 FROM operations_core.inventory_purchase p WHERE p.organization_id=$1 AND p.site_id=$2 AND p.id=$3`,[org,site,id])).rows[0]
 if(!r)throw new ApiFault(404)
 const lines=r.lines.map(l=>({id:l.id,itemId:l.item_id,unit:l.unit,orderedMinor:l.ordered_minor,receivedMinor:l.received_minor,remainingMinor:(BigInt(l.ordered_minor)-BigInt(l.received_minor)).toString()}))
 if(lines.some(l=>BigInt(l.remainingMinor)<0n))throw new ApiFault(409)
 return {id:r.id,purchaseRef:r.purchase_ref,supplierLabel:r.supplier_label,lines,status:lines.every(l=>l.remainingMinor==='0')?'received':lines.some(l=>l.receivedMinor!=='0')?'partial':'open'}
}
function checkedId(v:unknown):string{if(typeof v!=='string'||!validId(v))throw new ApiFault(400);return v}
export function createPurchaseHandler(deps:Deps){
 return async(request:Request):Promise<Response>=>{
  if(!['GET','POST','PATCH'].includes(request.method))return apiError(405)
  try{
   const {siteId,id}=documentScope(request)
   if(request.method==='GET'){
    return apiSuccess(await authorizedApi(request,{action:'stock:read',siteId},deps,async(sql,ctx)=>{
     if(id)return purchaseView(sql,ctx.organizationId,siteId,id)
     return {purchases:(await sql.query('SELECT id,purchase_ref,supplier_label,created_at FROM operations_core.inventory_purchase WHERE organization_id=$1 AND site_id=$2 ORDER BY created_at DESC,id LIMIT 200',[ctx.organizationId,siteId])).rows}
    }))
   }
   requireSameOrigin(request,deps.allowedOrigin)
   const input=await readJsonObject(request)
   if(request.method==='POST'){
    if(id)throw new ApiFault(400)
    exactFields(input,['purchaseRef','supplierLabel','lines'])
    const ref=plainText(input.purchaseRef),supplier=plainText(input.supplierLabel,160)
    if(!Array.isArray(input.lines)||input.lines.length<1||input.lines.length>50)throw new ApiFault(400)
    const lines=input.lines.map(o=>{
     if(!o||typeof o!=='object'||Array.isArray(o))throw new ApiFault(400)
     exactFields(o,['itemId','unit','quantityMinor'])
     return {itemId:checkedId(o.itemId),...positiveQuantity(o.unit,o.quantityMinor)}
    })
    if(new Set(lines.map(l=>l.itemId)).size!==lines.length)throw new ApiFault(400)
    return apiSuccess(await authorizedApi(request,{action:'stock:write',siteId},deps,async(sql,ctx)=>{
     const org=ctx.organizationId,purchaseId=randomUUID()
     for(const l of lines){
      const row=(await sql.query<{unit:Unit}>('SELECT unit FROM operations_core.inventory_item WHERE organization_id=$1 AND site_id=$2 AND id=$3',[org,siteId,l.itemId])).rows[0]
      if(!row)throw new ApiFault(404);if(row.unit!==l.unit)throw new ApiFault(409)
     }
     await sql.query('INSERT INTO operations_core.inventory_purchase(organization_id,id,site_id,purchase_ref,reference_key,supplier_label,created_by) VALUES($1,$2,$3,$4,$5,$6,$7)',[org,purchaseId,siteId,ref,normalizedKey(ref),supplier,ctx.subject])
     await sql.query('INSERT INTO operations_core.inventory_purchase_guard(organization_id,purchase_id,site_id) VALUES($1,$2,$3)',[org,purchaseId,siteId])
     for(const l of lines)await sql.query('INSERT INTO operations_core.inventory_purchase_line(organization_id,id,purchase_id,site_id,item_id,unit,ordered_minor) VALUES($1,$2,$3,$4,$5,$6,$7::bigint)',[org,randomUUID(),purchaseId,siteId,l.itemId,l.unit,l.minor])
     await auditDomain(sql,org,ctx.subject,'stock:write','inventory_purchase',purchaseId)
     return purchaseView(sql,org,siteId,purchaseId)
    }),201)
   }
   if(!id)throw new ApiFault(400)
   exactFields(input,['lineId','locationId','unit','quantityMinor','receiptRef','confirmed'])
   if(input.confirmed!==true)throw new ApiFault(400)
   const lineId=checkedId(input.lineId),location=checkedId(input.locationId),q=positiveQuantity(input.unit,input.quantityMinor),ref=plainText(input.receiptRef),key=normalizedKey(ref)
   const result=await authorizedApi(request,{action:'stock:write',siteId},deps,async(sql,ctx)=>{
    const org=ctx.organizationId
    if(!(await sql.query('SELECT purchase_id FROM operations_core.inventory_purchase_guard WHERE organization_id=$1 AND site_id=$2 AND purchase_id=$3 FOR UPDATE',[org,siteId,id])).rows.length)throw new ApiFault(404)
    const digest=createHash('sha256').update(JSON.stringify([id,lineId,location,q,ref,ctx.subject])).digest('hex')
    const prev=(await sql.query<Receipt>('SELECT '+receiptCols+' FROM operations_core.inventory_receipt WHERE organization_id=$1 AND site_id=$2 AND reference_key=$3',[org,siteId,key])).rows[0]
    if(prev){if(prev.request_digest!==digest)throw new ApiFault(409);return {receipt:receiptView(prev),purchase:await purchaseView(sql,org,siteId,id),replay:true}}
    const p=await purchaseView(sql,org,siteId,id),line=p.lines.find(l=>l.id===lineId)
    if(!line||!(await sql.query('SELECT id FROM operations_core.inventory_location WHERE organization_id=$1 AND site_id=$2 AND id=$3',[org,siteId,location])).rows.length)throw new ApiFault(404)
    if(line.unit!==q.unit||BigInt(q.minor)>BigInt(line.remainingMinor))throw new ApiFault(409)
    const row=(await sql.query<Receipt>(`INSERT INTO operations_core.inventory_receipt(organization_id,id,purchase_id,line_id,site_id,item_id,unit,location_id,quantity_minor,receipt_ref,reference_key,request_digest,received_by)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::bigint,$10,$11,$12,$13) RETURNING ${receiptCols}`,[org,randomUUID(),id,lineId,siteId,line.itemId,q.unit,location,q.minor,ref,key,digest,ctx.subject])).rows[0]
    await auditDomain(sql,org,ctx.subject,'stock:write','inventory_receipt',row.id)
    return {receipt:receiptView(row),purchase:await purchaseView(sql,org,siteId,id),replay:false}
   })
   return apiSuccess(result,result.replay?200:201)
  }catch(e){return domainFault(e)}
 }
}
