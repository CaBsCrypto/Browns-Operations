import {createHash,randomUUID} from 'node:crypto'
import {ApiFault,apiError,apiSuccess,authorizedApi,readJsonObject,validId,type ApiDependencies} from './core-api'
import {requireSameOrigin,exactFields,plainText,normalizedKey,auditDomain,domainFault} from './crm-input'
import {documentScope} from './finance-documents'
import {stockPosition,lockPosition,stockBalance,reservedBalance,stockView} from './inventory-stock'
import type {SqlExecutor} from './tenant-transaction'
import type {Unit} from '../inventory/quantity'
type Deps=ApiDependencies&{allowedOrigin:string}
export type Shipment={id:string;reservation_id:string;order_id:string;item_id:string;location_id:string;unit:Unit;quantity_minor:string;shipment_ref:string;assignee_membership_id:string;request_digest:string}
type Reservation={id:string;order_id:string;item_id:string;location_id:string;unit:Unit;quantity_minor:string}
type Event={event_kind:'release'|'dispatch'|'cancel';reason:string;actor:string;recorded_at:Date|string}
const columns='s.id,s.reservation_id,s.order_id,s.item_id,s.location_id,s.unit,r.quantity_minor::text,s.shipment_ref,s.assignee_membership_id,s.request_digest'
const join=' FROM operations_core.logistics_shipment s JOIN operations_core.inventory_reservation r ON r.organization_id=s.organization_id AND r.id=s.reservation_id'
const view=(s:Shipment)=>({id:s.id,reservationId:s.reservation_id,orderId:s.order_id,itemId:s.item_id,locationId:s.location_id,unit:s.unit,quantityMinor:s.quantity_minor,shipmentRef:s.shipment_ref,assigneeMembershipId:s.assignee_membership_id})
export function checkedLogisticsId(v:unknown):string{if(typeof v!=='string'||!validId(v))throw new ApiFault(400);return v}
export async function shipmentRow(sql:SqlExecutor,org:string,site:string,id:string){
 const s=(await sql.query<Shipment>('SELECT '+columns+join+' WHERE s.organization_id=$1 AND s.site_id=$2 AND s.id=$3',[org,site,id])).rows[0]
 if(!s)throw new ApiFault(404);return s
}
export async function shipmentEvents(sql:SqlExecutor,org:string,id:string){
 return (await sql.query<Event>('SELECT event_kind,reason,actor,recorded_at FROM operations_core.logistics_shipment_event WHERE organization_id=$1 AND shipment_id=$2 ORDER BY recorded_at,event_kind',[org,id])).rows
}
export function shipmentStatus(events:Event[]){return events.some(e=>e.event_kind==='dispatch')?'dispatched':events.some(e=>e.event_kind==='cancel')?'cancelled':events.some(e=>e.event_kind==='release')?'released':'prepared'}
export async function orderLock(sql:SqlExecutor,org:string,site:string,order:string){
 const r=(await sql.query<{status:string}>(`SELECT status FROM operations_core.work_order w WHERE organization_id=$1 AND site_id=$2 AND id=$3
 AND EXISTS(SELECT 1 FROM operations_core.quote_acceptance a WHERE a.organization_id=w.organization_id AND a.order_id=w.id) FOR SHARE OF w`,[org,site,order])).rows[0]
 if(!r)throw new ApiFault(404);return r.status
}
const activeOrder=(status:string)=>['confirmed','planned','assigned','in_progress'].includes(status)
async function member(sql:SqlExecutor,org:string,site:string,id:string,now:Date){
 const r=(await sql.query<{subject:string}>(`SELECT m.subject FROM operations_core.membership m WHERE m.organization_id=$1 AND m.id=$2 AND m.active AND m.role IN ('operations','warehouse')
 AND (m.expires_at IS NULL OR m.expires_at>$4::timestamptz) AND (m.organization_wide OR EXISTS(SELECT 1 FROM operations_core.membership_site x WHERE x.organization_id=m.organization_id AND x.membership_id=m.id AND x.site_id=$3)) FOR SHARE`,[org,id,site,now.toISOString()])).rows[0]
 if(!r)throw new ApiFault(404);return r.subject
}
export function createShipmentHandler(deps:Deps){
 return async(request:Request):Promise<Response>=>{
  if(!['GET','POST','PATCH'].includes(request.method))return apiError(405)
  try{
   const {siteId,id,q}=documentScope(request,['orderId'])
   const order=q.get('orderId')
   if(order!==null&&!validId(order)||id&&order!==null)throw new ApiFault(400)
   if(request.method==='GET')return apiSuccess(await authorizedApi(request,{action:'logistics:read',siteId},deps,async(sql,ctx)=>{
    const rows=(await sql.query<Shipment>('SELECT '+columns+join+' WHERE s.organization_id=$1 AND s.site_id=$2 AND ($3::text IS NULL OR s.id=$3) AND ($4::text IS NULL OR s.order_id=$4) ORDER BY s.prepared_at DESC,s.id LIMIT 200',[ctx.organizationId,siteId,id,order])).rows
    if(id&&!rows.length)throw new ApiFault(404)
    return {shipments:await Promise.all(rows.map(async s=>{const events=await shipmentEvents(sql,ctx.organizationId,s.id);return {...view(s),status:shipmentStatus(events),events}}))}
   }))
   if(order!==null)throw new ApiFault(400)
   requireSameOrigin(request,deps.allowedOrigin)
   const input=await readJsonObject(request),clock=deps.now??(()=>new Date())
   if(request.method==='POST'){
    if(id)throw new ApiFault(400)
    exactFields(input,['reservationId','assigneeMembershipId','shipmentRef','confirmed'])
    if(input.confirmed!==true)throw new ApiFault(400)
    const reservationId=checkedLogisticsId(input.reservationId),assigned=checkedLogisticsId(input.assigneeMembershipId),ref=plainText(input.shipmentRef),key=normalizedKey(ref)
    const result=await authorizedApi(request,{action:'logistics:write',siteId},deps,async(sql,ctx)=>{
     const org=ctx.organizationId,r=(await sql.query<Reservation>('SELECT id,order_id,item_id,location_id,unit,quantity_minor::text FROM operations_core.inventory_reservation WHERE organization_id=$1 AND site_id=$2 AND id=$3',[org,siteId,reservationId])).rows[0]
     if(!r)throw new ApiFault(404)
     const status=await orderLock(sql,org,siteId,r.order_id),p=await stockPosition(sql,org,siteId,r.item_id,r.location_id)
     await lockPosition(sql,p)
     const digest=createHash('sha256').update(JSON.stringify([reservationId,assigned,ref,ctx.subject])).digest('hex')
     const previous=(await sql.query<Shipment>('SELECT '+columns+join+' WHERE s.organization_id=$1 AND s.site_id=$2 AND s.reference_key=$3',[org,siteId,key])).rows[0]
     if(previous){if(previous.request_digest!==digest)throw new ApiFault(409);return {shipment:view(previous),replay:true}}
     if(!activeOrder(status)||!(await sql.query('SELECT id FROM operations_core.inventory_active_reservation WHERE organization_id=$1 AND id=$2',[org,reservationId])).rows.length)throw new ApiFault(409)
     await member(sql,org,siteId,assigned,clock())
     const newId=randomUUID()
     await sql.query(`INSERT INTO operations_core.logistics_shipment(organization_id,id,site_id,reservation_id,order_id,item_id,location_id,unit,assignee_membership_id,shipment_ref,reference_key,request_digest,prepared_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,[org,newId,siteId,reservationId,r.order_id,r.item_id,r.location_id,r.unit,assigned,ref,key,digest,ctx.subject])
     await auditDomain(sql,org,ctx.subject,'logistics:write','logistics_shipment',newId)
     return {shipment:view(await shipmentRow(sql,org,siteId,newId)),replay:false}
    })
    return apiSuccess(result,result.replay?200:201)
   }
   if(!id)throw new ApiFault(400)
   exactFields(input,['action','reason','confirmed'])
   const action=input.action
   if(input.confirmed!==true||action!=='release'&&action!=='dispatch'&&action!=='cancel')throw new ApiFault(400)
   const reason=plainText(input.reason,500,5)
   return apiSuccess(await authorizedApi(request,{action:'logistics:write',siteId},deps,async(sql,ctx)=>{
    const org=ctx.organizationId,s=await shipmentRow(sql,org,siteId,id)
    const orderStatus=await orderLock(sql,org,siteId,s.order_id),p=await stockPosition(sql,org,siteId,s.item_id,s.location_id)
    await lockPosition(sql,p)
    const events=await shipmentEvents(sql,org,id),state=shipmentStatus(events),prev=events.find(e=>e.event_kind===action)
    if(prev){if(prev.reason!==reason||prev.actor!==ctx.subject)throw new ApiFault(409);return {shipment:view(s),status:state,replay:true,stock:await stockView(sql,p)}}
    if(state==='dispatched'||state==='cancelled'||action==='release'&&state!=='prepared'||action==='dispatch'&&state!=='released')throw new ApiFault(409)
    if(action!=='cancel'){
     if(!activeOrder(orderStatus)||!(await sql.query('SELECT id FROM operations_core.inventory_active_reservation WHERE organization_id=$1 AND id=$2',[org,s.reservation_id])).rows.length)throw new ApiFault(409)
     const assignee=await member(sql,org,siteId,s.assignee_membership_id,clock())
     if(action==='dispatch'&&(assignee!==ctx.subject||await stockBalance(sql,p)<await reservedBalance(sql,p)))throw new ApiFault(409)
    }
    await sql.query('INSERT INTO operations_core.logistics_shipment_event(organization_id,shipment_id,site_id,event_kind,reason,actor) VALUES($1,$2,$3,$4,$5,$6)',[org,id,siteId,action,reason,ctx.subject])
    await auditDomain(sql,org,ctx.subject,'logistics:write','logistics_shipment_'+action,id)
    return {shipment:view(s),status:shipmentStatus(await shipmentEvents(sql,org,id)),replay:false,stock:await stockView(sql,p)}
   }))
  }catch(e){return domainFault(e)}
 }
}
