import {createHash,randomUUID} from 'node:crypto'
import {ApiFault,apiError,apiSuccess,authorizedApi,readJsonObject,type ApiDependencies} from './core-api'
import {requireSameOrigin,exactFields,plainText,normalizedKey,auditDomain,domainFault} from './crm-input'
import {documentScope} from './finance-documents'
import {positiveQuantity} from './inventory-purchases'
import {stockPosition,lockPosition} from './inventory-stock'
import {shipmentRow,shipmentEvents,shipmentStatus,type Shipment} from './logistics-shipment'
import type {SqlExecutor} from './tenant-transaction'
type Deps=ApiDependencies&{allowedOrigin:string}
type Event={id:string;shipment_id:string;outcome:'delivered'|'missing';quantity_minor:string;delivery_ref:string;evidence_label:string;evidence_digest:string;reason:string;confirmed_by:string;confirmed_at:Date|string;request_digest:string}
const cols='id,shipment_id,outcome,quantity_minor::text,delivery_ref,evidence_label,evidence_digest,reason,confirmed_by,confirmed_at,request_digest'
const view=(e:Event)=>({id:e.id,shipmentId:e.shipment_id,outcome:e.outcome,quantityMinor:e.quantity_minor,deliveryRef:e.delivery_ref,evidenceLabel:e.evidence_label,evidenceDigest:e.evidence_digest,reason:e.reason,confirmedBy:e.confirmed_by,confirmedAt:e.confirmed_at})
export async function deliverySnapshot(sql:SqlExecutor,org:string,site:string,s:Shipment){
 const row=(await sql.query<{delivered:string;missing:string;dispatched:boolean;events:Event[]}>(`WITH events AS (SELECT ${cols} FROM operations_core.logistics_delivery_event WHERE organization_id=$1 AND site_id=$2 AND shipment_id=$3)
 SELECT coalesce((SELECT sum(quantity_minor::numeric) FROM events WHERE outcome='delivered'),0)::text AS delivered,
 coalesce((SELECT sum(quantity_minor::numeric) FROM events WHERE outcome='missing'),0)::text AS missing,
 EXISTS(SELECT 1 FROM operations_core.logistics_shipment_event WHERE organization_id=$1 AND shipment_id=$3 AND event_kind='dispatch') AS dispatched,
 (SELECT coalesce(json_agg(e ORDER BY confirmed_at,id),'[]'::json) FROM (SELECT * FROM events ORDER BY confirmed_at,id LIMIT 200)e) AS events`,[org,site,s.id])).rows[0]
 const total=row.dispatched?BigInt(s.quantity_minor):0n,delivered=BigInt(row.delivered),missing=BigInt(row.missing),remaining=total-delivered-missing
 if(remaining<0n)throw new ApiFault(409)
 return {shipmentId:s.id,orderId:s.order_id,unit:s.unit,dispatchedMinor:total.toString(),deliveredMinor:row.delivered,missingMinor:row.missing,pendingMinor:remaining.toString(),
  status:!row.dispatched?'not_dispatched':remaining===0n?(missing>0n?'completed_with_shortage':'delivered'):delivered+missing===0n?'in_transit':'partial',events:row.events.map(view),detailLimit:200}
}
export function createDeliveryHandler(deps:Deps){
 return async(request:Request):Promise<Response>=>{
  if(!['GET','POST'].includes(request.method))return apiError(405)
  try{
   const {siteId,id}=documentScope(request);if(!id)throw new ApiFault(400)
   if(request.method==='GET')return apiSuccess(await authorizedApi(request,{action:'logistics:read',siteId},deps,async(sql,ctx)=>deliverySnapshot(sql,ctx.organizationId,siteId,await shipmentRow(sql,ctx.organizationId,siteId,id))))
   requireSameOrigin(request,deps.allowedOrigin)
   const input=await readJsonObject(request)
   exactFields(input,['outcome','unit','quantityMinor','deliveryRef','evidenceLabel','reason','confirmed'])
   if(input.confirmed!==true||input.outcome!=='delivered'&&input.outcome!=='missing')throw new ApiFault(400)
   const value=positiveQuantity(input.unit,input.quantityMinor),ref=plainText(input.deliveryRef),label=plainText(input.evidenceLabel,500,5),reason=plainText(input.reason,500,5),key=normalizedKey(ref)
   const result=await authorizedApi(request,{action:'logistics:write',siteId},deps,async(sql,ctx)=>{
    const org=ctx.organizationId,s=await shipmentRow(sql,org,siteId,id)
    if(s.assignee_membership_id!==ctx.membershipId)throw new ApiFault(404)
    if(s.unit!==value.unit)throw new ApiFault(409)
    const p=await stockPosition(sql,org,siteId,s.item_id,s.location_id)
    await lockPosition(sql,p)
    if(shipmentStatus(await shipmentEvents(sql,org,id))!=='dispatched')throw new ApiFault(409)
    const digest=createHash('sha256').update(JSON.stringify([id,input.outcome,value,ref,label,reason,ctx.subject])).digest('hex')
    const prev=(await sql.query<Event>('SELECT '+cols+' FROM operations_core.logistics_delivery_event WHERE organization_id=$1 AND site_id=$2 AND reference_key=$3',[org,siteId,key])).rows[0]
    if(prev){if(prev.request_digest!==digest)throw new ApiFault(409);return {event:view(prev),delivery:await deliverySnapshot(sql,org,siteId,s),replay:true}}
    const state=await deliverySnapshot(sql,org,siteId,s)
    if(BigInt(value.minor)>BigInt(state.pendingMinor))throw new ApiFault(409)
    const event=(await sql.query<Event>(`INSERT INTO operations_core.logistics_delivery_event(organization_id,id,shipment_id,site_id,outcome,quantity_minor,delivery_ref,reference_key,evidence_label,evidence_digest,reason,request_digest,confirmed_by)
     VALUES($1,$2,$3,$4,$5,$6::bigint,$7,$8,$9,$10,$11,$12,$13) RETURNING ${cols}`,[org,randomUUID(),id,siteId,input.outcome,value.minor,ref,key,label,createHash('sha256').update(label).digest('hex'),reason,digest,ctx.subject])).rows[0]
    await auditDomain(sql,org,ctx.subject,'logistics:write','logistics_delivery_'+input.outcome,event.id)
    return {event:view(event),delivery:await deliverySnapshot(sql,org,siteId,s),replay:false}
   })
   return apiSuccess(result,result.replay?200:201)
  }catch(e){return domainFault(e)}
 }
}
