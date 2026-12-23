import {createHash,randomUUID} from 'node:crypto'
import {ApiFault,apiError,apiSuccess,authorizedApi,readJsonObject,validId,type ApiDependencies} from './core-api'
import {requireSameOrigin,exactFields,plainText,normalizedKey,auditDomain,domainFault} from './crm-input'
import {documentScope} from './finance-documents'
import {positiveQuantity} from './inventory-purchases'
import {stockPosition,lockPosition,stockView} from './inventory-stock'
import {shipmentRow,shipmentEvents,shipmentStatus,checkedLogisticsId} from './logistics-shipment'
import type {SqlExecutor} from './tenant-transaction'
type Deps=ApiDependencies&{allowedOrigin:string}
type ReturnRow={id:string;shipment_id:string;delivery_event_id:string;quantity_minor:string;return_ref:string;reason:string;evidence_label:string;received_by:string;request_digest:string}
const cols='id,shipment_id,delivery_event_id,quantity_minor::text,return_ref,reason,evidence_label,received_by,request_digest'
const view=(r:ReturnRow)=>({id:r.id,shipmentId:r.shipment_id,deliveryEventId:r.delivery_event_id,quantityMinor:r.quantity_minor,returnRef:r.return_ref,reason:r.reason,evidenceLabel:r.evidence_label,receivedBy:r.received_by})
type Recon={id:string;order_id:string;item_id:string;location_id:string;unit:string;dispatched:string;delivered:string;missing:string;returned_delivered:string;returned_missing:string}
export async function shipmentReconciliation(sql:SqlExecutor,org:string,site:string,id:string|null,order:string|null){
 // One statement. Each shipment stays tagged with item/unit; no mixed quantity.
 const rows=(await sql.query<Recon>(`SELECT s.id,s.order_id,s.item_id,s.location_id,s.unit,
 CASE WHEN EXISTS(SELECT 1 FROM operations_core.logistics_shipment_event e WHERE e.organization_id=s.organization_id AND e.shipment_id=s.id AND e.event_kind='dispatch') THEN r.quantity_minor::text ELSE '0' END AS dispatched,
 coalesce((SELECT sum(d.quantity_minor) FROM operations_core.logistics_delivery_event d WHERE d.organization_id=s.organization_id AND d.shipment_id=s.id AND d.outcome='delivered'),0)::text AS delivered,
 coalesce((SELECT sum(d.quantity_minor) FROM operations_core.logistics_delivery_event d WHERE d.organization_id=s.organization_id AND d.shipment_id=s.id AND d.outcome='missing'),0)::text AS missing,
 coalesce((SELECT sum(t.quantity_minor) FROM operations_core.logistics_return t JOIN operations_core.logistics_delivery_event d ON d.organization_id=t.organization_id AND d.id=t.delivery_event_id WHERE t.organization_id=s.organization_id AND t.shipment_id=s.id AND d.outcome='delivered'),0)::text AS returned_delivered,
 coalesce((SELECT sum(t.quantity_minor) FROM operations_core.logistics_return t JOIN operations_core.logistics_delivery_event d ON d.organization_id=t.organization_id AND d.id=t.delivery_event_id WHERE t.organization_id=s.organization_id AND t.shipment_id=s.id AND d.outcome='missing'),0)::text AS returned_missing
 FROM operations_core.logistics_shipment s JOIN operations_core.inventory_reservation r ON r.organization_id=s.organization_id AND r.id=s.reservation_id
 WHERE s.organization_id=$1 AND s.site_id=$2 AND ($3::text IS NULL OR s.id=$3) AND ($4::text IS NULL OR s.order_id=$4) ORDER BY s.id LIMIT 201`,[org,site,id,order])).rows
 if(id&&!rows.length)throw new ApiFault(404)
 if(rows.length>200)throw new ApiFault(409)
 return rows.map(r=>{
  const d=BigInt(r.dispatched),del=BigInt(r.delivered),missing=BigInt(r.missing),rd=BigInt(r.returned_delivered),rm=BigInt(r.returned_missing)
  const pending=d-del-missing,retained=del-rd,unresolved=missing-rm,returned=rd+rm
  if([pending,retained,unresolved].some(n=>n<0n))throw new ApiFault(409)
  return {shipmentId:r.id,orderId:r.order_id,itemId:r.item_id,locationId:r.location_id,unit:r.unit,dispatchedMinor:r.dispatched,deliveredGrossMinor:r.delivered,missingGrossMinor:r.missing,pendingMinor:pending.toString(),deliveredRetainedMinor:retained.toString(),unresolvedMissingMinor:unresolved.toString(),returnedMinor:returned.toString(),netStockOutMinor:(d-returned).toString()}
 })
}
export function createReturnHandler(deps:Deps){
 return async(request:Request):Promise<Response>=>{
  if(!['GET','POST'].includes(request.method))return apiError(405)
  try{
   const {siteId,id,q}=documentScope(request,['orderId']),order=q.get('orderId')
   if(order!==null&&!validId(order)||id&&order!==null||!id&&!order)throw new ApiFault(400)
   if(request.method==='GET')return apiSuccess(await authorizedApi(request,{action:'logistics:read',siteId},deps,async(sql,ctx)=>{
    if(order&&!(await sql.query('SELECT id FROM operations_core.work_order WHERE organization_id=$1 AND site_id=$2 AND id=$3',[ctx.organizationId,siteId,order])).rows.length)throw new ApiFault(404)
    return {shipments:await shipmentReconciliation(sql,ctx.organizationId,siteId,id,order)}
   }))
   if(!id||order!==null)throw new ApiFault(400)
   requireSameOrigin(request,deps.allowedOrigin)
   const input=await readJsonObject(request)
   exactFields(input,['deliveryEventId','unit','quantityMinor','returnRef','reason','evidenceLabel','confirmed','restockable'])
   if(input.confirmed!==true||input.restockable!==true)throw new ApiFault(400)
   const eventId=checkedLogisticsId(input.deliveryEventId),val=positiveQuantity(input.unit,input.quantityMinor),ref=plainText(input.returnRef),reason=plainText(input.reason,500,5),label=plainText(input.evidenceLabel,500,5),key=normalizedKey(ref)
   const result=await authorizedApi(request,{action:'stock:write',siteId},deps,async(sql,ctx)=>{
    const org=ctx.organizationId,s=await shipmentRow(sql,org,siteId,id),p=await stockPosition(sql,org,siteId,s.item_id,s.location_id)
    if(val.unit!==s.unit)throw new ApiFault(409)
    await lockPosition(sql,p)
    if(shipmentStatus(await shipmentEvents(sql,org,id))!=='dispatched')throw new ApiFault(409)
    const digest=createHash('sha256').update(JSON.stringify([id,eventId,val,ref,reason,label,ctx.subject])).digest('hex')
    const prev=(await sql.query<ReturnRow>('SELECT '+cols+' FROM operations_core.logistics_return WHERE organization_id=$1 AND site_id=$2 AND reference_key=$3',[org,siteId,key])).rows[0]
    if(prev){if(prev.request_digest!==digest)throw new ApiFault(409);return {returned:view(prev),stock:await stockView(sql,p),reconciliation:(await shipmentReconciliation(sql,org,siteId,id,null))[0],replay:true}}
    const event=(await sql.query<{quantity:string;returned:string}>(`SELECT d.quantity_minor::text AS quantity,
     coalesce((SELECT sum(t.quantity_minor) FROM operations_core.logistics_return t WHERE t.organization_id=d.organization_id AND t.delivery_event_id=d.id),0)::text AS returned
     FROM operations_core.logistics_delivery_event d WHERE d.organization_id=$1 AND d.site_id=$2 AND d.shipment_id=$3 AND d.id=$4`,[org,siteId,id,eventId])).rows[0]
    if(!event)throw new ApiFault(404)
    if(BigInt(val.minor)>BigInt(event.quantity)-BigInt(event.returned))throw new ApiFault(409)
    const row=(await sql.query<ReturnRow>(`INSERT INTO operations_core.logistics_return(organization_id,id,site_id,shipment_id,delivery_event_id,quantity_minor,return_ref,reference_key,reason,evidence_label,request_digest,received_by)
      VALUES($1,$2,$3,$4,$5,$6::bigint,$7,$8,$9,$10,$11,$12) RETURNING ${cols}`,[org,randomUUID(),siteId,id,eventId,val.minor,ref,key,reason,label,digest,ctx.subject])).rows[0]
    await auditDomain(sql,org,ctx.subject,'stock:write','logistics_return',row.id)
    return {returned:view(row),stock:await stockView(sql,p),reconciliation:(await shipmentReconciliation(sql,org,siteId,id,null))[0],replay:false}
   })
   return apiSuccess(result,result.replay?200:201)
  }catch(e){return domainFault(e)}
 }
}
