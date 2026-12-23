import {createHash,randomUUID} from 'node:crypto'
import {ApiFault,apiError,apiSuccess,authorizedApi,readJsonObject,validId,type ApiDependencies} from './core-api'
import {requireSameOrigin,exactFields,plainText,normalizedKey,auditDomain,domainFault} from './crm-input'
import {documentScope} from './finance-documents'
import {positiveQuantity} from './inventory-purchases'
import type {Unit} from '../inventory/quantity'
import type {SqlExecutor} from './tenant-transaction'
type Deps=ApiDependencies&{allowedOrigin:string}
export type Position={org:string;site:string;item:string;location:string;unit:Unit}
export async function stockPosition(sql:SqlExecutor,org:string,site:string,item:string,location:string):Promise<Position>{
 const row=(await sql.query<{unit:Unit}>(`SELECT i.unit FROM operations_core.inventory_item i JOIN operations_core.inventory_location l ON l.organization_id=i.organization_id AND l.site_id=i.site_id
 WHERE i.organization_id=$1 AND i.site_id=$2 AND i.id=$3 AND l.id=$4`,[org,site,item,location])).rows[0]
 if(!row)throw new ApiFault(404)
 return {org,site,item,location,unit:row.unit}
}
const params=(p:Position)=>[p.org,p.site,p.item,p.location,p.unit]
export async function lockPosition(sql:SqlExecutor,p:Position){
 // Updating the existing guard also causes a native repeatable-read transaction
 // with a stale snapshot to fail serialization rather than accept stale availability.
 if(!(await sql.query(`INSERT INTO operations_core.inventory_position_guard(organization_id,site_id,item_id,location_id,unit) VALUES($1,$2,$3,$4,$5)
 ON CONFLICT(organization_id,item_id,location_id) DO UPDATE SET unit=excluded.unit
 WHERE inventory_position_guard.site_id=excluded.site_id AND inventory_position_guard.unit=excluded.unit RETURNING item_id`,params(p))).rows.length)throw new ApiFault(503)
}
export async function stockBalance(sql:SqlExecutor,p:Position):Promise<bigint>{
 const r=(await sql.query<{balance:string}>(`SELECT coalesce(sum(CASE WHEN direction='in' THEN quantity_minor ELSE -quantity_minor END),0)::text AS balance FROM operations_core.inventory_kardex WHERE organization_id=$1 AND site_id=$2 AND item_id=$3 AND location_id=$4 AND unit=$5`,params(p))).rows[0]
 const balance=BigInt(r.balance);if(balance<0n)throw new ApiFault(409);return balance
}
export async function reservedBalance(sql:SqlExecutor,p:Position):Promise<bigint>{
 const r=(await sql.query<{reserved:string}>('SELECT coalesce(sum(quantity_minor),0)::text AS reserved FROM operations_core.inventory_active_reservation WHERE organization_id=$1 AND site_id=$2 AND item_id=$3 AND location_id=$4 AND unit=$5',params(p))).rows[0]
 return BigInt(r.reserved)
}
export async function availableBalance(sql:SqlExecutor,p:Position):Promise<bigint>{
 const balance=await stockBalance(sql,p)-await reservedBalance(sql,p)
 if(balance<0n)throw new ApiFault(409);return balance
}
export async function stockView(sql:SqlExecutor,p:Position){
 const r=(await sql.query<{balance:string;reserved:string;events:unknown[]}>(`WITH events AS (
 SELECT source_id,source_kind,direction,quantity_minor::text,reference,reason,actor,recorded_at FROM operations_core.inventory_kardex
 WHERE organization_id=$1 AND site_id=$2 AND item_id=$3 AND location_id=$4 AND unit=$5
 ) SELECT (SELECT coalesce(sum(CASE WHEN direction='in' THEN quantity_minor::numeric ELSE -quantity_minor::numeric END),0)::text FROM events) AS balance,
 (SELECT coalesce(sum(quantity_minor),0)::text FROM operations_core.inventory_active_reservation WHERE organization_id=$1 AND site_id=$2 AND item_id=$3 AND location_id=$4 AND unit=$5) AS reserved,
 (SELECT coalesce(json_agg(e ORDER BY recorded_at DESC,source_kind,source_id),'[]'::json) FROM (SELECT * FROM events ORDER BY recorded_at DESC,source_kind,source_id LIMIT 200)e) AS events`,params(p))).rows[0]
 if(BigInt(r.balance)<BigInt(r.reserved))throw new ApiFault(409)
 return {itemId:p.item,locationId:p.location,unit:p.unit,onHandMinor:r.balance,reservedMinor:r.reserved,availableMinor:(BigInt(r.balance)-BigInt(r.reserved)).toString(),events:r.events,detailLimit:200}
}
export function createStockHandler(deps:Deps){
 return async(request:Request):Promise<Response>=>{
  if(!['GET','POST'].includes(request.method))return apiError(405)
  try{
   const {siteId,id,q}=documentScope(request,['locationId'])
   const location=q.get('locationId')
   if(!id||!location||!validId(location))throw new ApiFault(400)
   if(request.method==='GET')return apiSuccess(await authorizedApi(request,{action:'stock:read',siteId},deps,async(sql,ctx)=>stockView(sql,await stockPosition(sql,ctx.organizationId,siteId,id,location))))
   requireSameOrigin(request,deps.allowedOrigin)
   const input=await readJsonObject(request)
   exactFields(input,['direction','unit','quantityMinor','adjustmentRef','reason','confirmed'])
   if(input.confirmed!==true||input.direction!=='in'&&input.direction!=='out')throw new ApiFault(400)
   const value=positiveQuantity(input.unit,input.quantityMinor),ref=plainText(input.adjustmentRef),reason=plainText(input.reason,500,5),key=normalizedKey(ref)
   const result=await authorizedApi(request,{action:'stock:write',siteId},deps,async(sql,ctx)=>{
    const p=await stockPosition(sql,ctx.organizationId,siteId,id,location)
    if(value.unit!==p.unit)throw new ApiFault(409)
    await lockPosition(sql,p)
    const digest=createHash('sha256').update(JSON.stringify([p.item,p.location,input.direction,value,ref,reason,ctx.subject])).digest('hex')
    const previous=(await sql.query<{id:string;request_digest:string}>('SELECT id,request_digest FROM operations_core.inventory_adjustment WHERE organization_id=$1 AND site_id=$2 AND reference_key=$3',[p.org,p.site,key])).rows[0]
    if(previous){if(previous.request_digest!==digest)throw new ApiFault(409);return {adjustmentId:previous.id,replay:true,stock:await stockView(sql,p)}}
    if(input.direction==='out'&&BigInt(value.minor)>await availableBalance(sql,p))throw new ApiFault(409)
    const adjustmentId=randomUUID()
    await sql.query(`INSERT INTO operations_core.inventory_adjustment(organization_id,id,site_id,item_id,location_id,unit,direction,quantity_minor,adjustment_ref,reference_key,reason,request_digest,recorded_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8::bigint,$9,$10,$11,$12,$13)`,[p.org,adjustmentId,p.site,p.item,p.location,p.unit,input.direction,value.minor,ref,key,reason,digest,ctx.subject])
    await auditDomain(sql,p.org,ctx.subject,'stock:write','inventory_adjustment',adjustmentId)
    return {adjustmentId,replay:false,stock:await stockView(sql,p)}
   })
   return apiSuccess(result,result.replay?200:201)
  }catch(e){return domainFault(e)}
 }
}
