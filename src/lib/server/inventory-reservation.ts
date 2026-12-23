import {createHash,randomUUID} from 'node:crypto'
import {ApiFault,apiError,apiSuccess,authorizedApi,readJsonObject,validId,type ApiDependencies} from './core-api'
import {requireSameOrigin,exactFields,plainText,normalizedKey,auditDomain,domainFault} from './crm-input'
import {documentScope} from './finance-documents'
import {positiveQuantity} from './inventory-purchases'
import {stockPosition,lockPosition,availableBalance,stockView} from './inventory-stock'
import type {Unit} from '../inventory/quantity'
type Deps=ApiDependencies&{allowedOrigin:string}
type Reservation={id:string;order_id:string;item_id:string;location_id:string;unit:Unit;quantity_minor:string;reservation_ref:string;reason:string;reserved_by:string;request_digest:string}
const cols='id,order_id,item_id,location_id,unit,quantity_minor::text,reservation_ref,reason,reserved_by,request_digest'
const view=(r:Reservation)=>({id:r.id,orderId:r.order_id,itemId:r.item_id,locationId:r.location_id,unit:r.unit,quantityMinor:r.quantity_minor,reservationRef:r.reservation_ref,reason:r.reason,reservedBy:r.reserved_by})
function checkedId(v:unknown):string{if(typeof v!=='string'||!validId(v))throw new ApiFault(400);return v}
export function createReservationHandler(deps:Deps){
 return async(request:Request):Promise<Response>=>{
  if(!['GET','POST','PATCH'].includes(request.method))return apiError(405)
  try{
   const {siteId,id,q}=documentScope(request,['orderId'])
   const orderFilter=q.get('orderId');if(orderFilter!==null&&!validId(orderFilter))throw new ApiFault(400)
   if(request.method==='GET')return apiSuccess(await authorizedApi(request,{action:'stock:read',siteId},deps,async(sql,ctx)=>{
    const rows=(await sql.query<Reservation&{released:boolean;dispatched:boolean}>(`SELECT ${cols},EXISTS(SELECT 1 FROM operations_core.inventory_reservation_release x WHERE x.organization_id=r.organization_id AND x.reservation_id=r.id) AS released,
     EXISTS(SELECT 1 FROM operations_core.logistics_shipment s JOIN operations_core.logistics_shipment_event e ON e.organization_id=s.organization_id AND e.shipment_id=s.id WHERE s.organization_id=r.organization_id AND s.reservation_id=r.id AND e.event_kind='dispatch') AS dispatched
     FROM operations_core.inventory_reservation r WHERE organization_id=$1 AND site_id=$2 AND ($3::text IS NULL OR id=$3) AND ($4::text IS NULL OR order_id=$4) ORDER BY reserved_at DESC,id LIMIT 200`,[ctx.organizationId,siteId,id,orderFilter])).rows
    if(id&&!rows.length)throw new ApiFault(404)
    return {reservations:rows.map(r=>({...view(r),status:r.dispatched?'dispatched':r.released?'released':'active'}))}
   }))
   if(orderFilter!==null)throw new ApiFault(400)
   requireSameOrigin(request,deps.allowedOrigin)
   const input=await readJsonObject(request)
   if(request.method==='POST'){
    if(id)throw new ApiFault(400)
    exactFields(input,['orderId','itemId','locationId','unit','quantityMinor','reservationRef','reason','confirmed'])
    if(input.confirmed!==true)throw new ApiFault(400)
    const order=checkedId(input.orderId),item=checkedId(input.itemId),loc=checkedId(input.locationId),val=positiveQuantity(input.unit,input.quantityMinor),ref=plainText(input.reservationRef),reason=plainText(input.reason,500,5),key=normalizedKey(ref)
    const result=await authorizedApi(request,{action:'stock:write',siteId},deps,async(sql,ctx)=>{
     const org=ctx.organizationId,p=await stockPosition(sql,org,siteId,item,loc)
     if(val.unit!==p.unit)throw new ApiFault(409)
     // Lock order before position, consistently with subsequent dispatch operations.
     const w=(await sql.query<{status:string}>(`SELECT w.status FROM operations_core.work_order w WHERE w.organization_id=$1 AND w.site_id=$2 AND w.id=$3
      AND EXISTS(SELECT 1 FROM operations_core.quote_acceptance a WHERE a.organization_id=w.organization_id AND a.order_id=w.id) FOR SHARE OF w`,[org,siteId,order])).rows[0]
     if(!w)throw new ApiFault(404)
     await lockPosition(sql,p)
     const digest=createHash('sha256').update(JSON.stringify([order,item,loc,val,ref,reason,ctx.subject])).digest('hex')
     const prev=(await sql.query<Reservation>('SELECT '+cols+' FROM operations_core.inventory_reservation WHERE organization_id=$1 AND site_id=$2 AND reference_key=$3',[org,siteId,key])).rows[0]
     if(prev){if(prev.request_digest!==digest)throw new ApiFault(409);return {reservation:view(prev),stock:await stockView(sql,p),replay:true}}
     if(!['confirmed','planned','assigned','in_progress'].includes(w.status)||BigInt(val.minor)>await availableBalance(sql,p))throw new ApiFault(409)
     const r=(await sql.query<Reservation>(`INSERT INTO operations_core.inventory_reservation(organization_id,id,site_id,order_id,item_id,location_id,unit,quantity_minor,reservation_ref,reference_key,reason,request_digest,reserved_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8::bigint,$9,$10,$11,$12,$13) RETURNING ${cols}`,[org,randomUUID(),siteId,order,item,loc,val.unit,val.minor,ref,key,reason,digest,ctx.subject])).rows[0]
     await auditDomain(sql,org,ctx.subject,'stock:write','inventory_reservation',r.id)
     return {reservation:view(r),stock:await stockView(sql,p),replay:false}
    })
    return apiSuccess(result,result.replay?200:201)
   }
   if(!id)throw new ApiFault(400)
   exactFields(input,['reason','confirmed'])
   if(input.confirmed!==true)throw new ApiFault(400)
   const reason=plainText(input.reason,500,5)
   return apiSuccess(await authorizedApi(request,{action:'stock:write',siteId},deps,async(sql,ctx)=>{
    const org=ctx.organizationId,r=(await sql.query<Reservation>('SELECT '+cols+' FROM operations_core.inventory_reservation WHERE organization_id=$1 AND site_id=$2 AND id=$3',[org,siteId,id])).rows[0]
    if(!r)throw new ApiFault(404)
    const p=await stockPosition(sql,org,siteId,r.item_id,r.location_id)
    await lockPosition(sql,p)
    const prev=(await sql.query<{reason:string;released_by:string}>('SELECT reason,released_by FROM operations_core.inventory_reservation_release WHERE organization_id=$1 AND reservation_id=$2',[org,id])).rows[0]
    if(prev){if(prev.reason!==reason||prev.released_by!==ctx.subject)throw new ApiFault(409);return {reservationId:id,replay:true,stock:await stockView(sql,p)}}
    if((await sql.query(`SELECT s.id FROM operations_core.logistics_shipment s WHERE s.organization_id=$1 AND s.reservation_id=$2 AND NOT EXISTS(
     SELECT 1 FROM operations_core.logistics_shipment_event e WHERE e.organization_id=s.organization_id AND e.shipment_id=s.id AND e.event_kind='cancel')`,[org,id])).rows.length)throw new ApiFault(409)
    await sql.query('INSERT INTO operations_core.inventory_reservation_release(organization_id,reservation_id,site_id,reason,released_by) VALUES($1,$2,$3,$4,$5)',[org,id,siteId,reason,ctx.subject])
    await auditDomain(sql,org,ctx.subject,'stock:write','inventory_reservation_release',id)
    return {reservationId:id,replay:false,stock:await stockView(sql,p)}
   }))
  }catch(e){return domainFault(e)}
 }
}
