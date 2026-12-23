import {randomUUID} from 'node:crypto'
import {ApiFault,apiError,apiSuccess,authorizedApi,readJsonObject,validId,type ApiDependencies} from './core-api'
import {requireSameOrigin,exactFields,plainText,normalizedKey,auditDomain,domainFault} from './crm-input'
import {documentScope} from './finance-documents'
import {isUnit,type Unit} from '../inventory/quantity'
type Deps=ApiDependencies&{allowedOrigin:string}
const config={
 items:{table:'inventory_item',key:'sku',columns:'id,name,sku,unit,created_by'},
 warehouses:{table:'inventory_warehouse',key:'code',columns:'id,name,code,created_by'},
 locations:{table:'inventory_location',key:'code',columns:'id,name,code,warehouse_id,created_by'}
} as const
type Kind=keyof typeof config
type Row={id:string;name:string;sku?:string;unit?:Unit;code?:string;warehouse_id?:string;created_by:string}
const view=(r:Row)=>({id:r.id,name:r.name,...(r.sku!==undefined?{sku:r.sku,unit:r.unit}:{code:r.code}),...(r.warehouse_id!==undefined?{warehouseId:r.warehouse_id}:{}),createdBy:r.created_by})
export function createInventoryCatalogHandler(deps:Deps){
 return async(request:Request):Promise<Response>=>{
  if(!['GET','POST'].includes(request.method))return apiError(405)
  try{
   const {siteId,id,q}=documentScope(request,['kind','warehouseId','search'])
   const kind=q.get('kind')
   if(kind!=='items'&&kind!=='warehouses'&&kind!=='locations')throw new ApiFault(400)
   const cfg=config[kind as Kind],warehouseFilter=q.get('warehouseId'),search=q.get('search')
   if(warehouseFilter!==null&&(kind!=='locations'||!validId(warehouseFilter)))throw new ApiFault(400)
   if(id&&(warehouseFilter||search!==null))throw new ApiFault(400)
   if(request.method==='GET'){
    const searchTerm=search===null?null:normalizedKey(plainText(search,100))
    return apiSuccess(await authorizedApi(request,{action:'stock:read',siteId},deps,async(sql,ctx)=>{
     const args=[ctx.organizationId,siteId,id,searchTerm,...(kind==='locations'?[warehouseFilter]:[])]
     const rows=(await sql.query<Row>(`SELECT ${cfg.columns} FROM operations_core.${cfg.table}
       WHERE organization_id=$1 AND site_id=$2 AND ($3::text IS NULL OR id=$3)
       AND ($4::text IS NULL OR strpos(${cfg.key}_key,$4)>0 OR strpos(lower(name),$4)>0)${kind==='locations'?' AND ($5::text IS NULL OR warehouse_id=$5)':''}
       ORDER BY ${cfg.key}_key,id LIMIT 200`,args)).rows
     if(id&&!rows.length)throw new ApiFault(404)
     return {kind,records:rows.map(view),limit:200}
    }))
   }
   if(id||warehouseFilter||search!==null)throw new ApiFault(400)
   requireSameOrigin(request,deps.allowedOrigin)
   const input=await readJsonObject(request)
   exactFields(input,kind==='items'?['sku','name','unit']:kind==='warehouses'?['code','name']:['code','name','warehouseId'])
   const code=plainText(input[cfg.key],64),key=normalizedKey(code),name=plainText(input.name,160)
   if(!key||kind==='items'&&!isUnit(input.unit))throw new ApiFault(400)
   if(kind==='locations'&&(typeof input.warehouseId!=='string'||!validId(input.warehouseId)))throw new ApiFault(400)
   return apiSuccess(await authorizedApi(request,{action:'stock:write',siteId},deps,async(sql,ctx)=>{
    if(kind==='locations'&&!(await sql.query('SELECT id FROM operations_core.inventory_warehouse WHERE organization_id=$1 AND site_id=$2 AND id=$3',[ctx.organizationId,siteId,input.warehouseId])).rows.length)throw new ApiFault(404)
    const newId=randomUUID(),extra=kind==='items'?'unit':kind==='locations'?'warehouse_id':null
    const row=(await sql.query<Row>(`INSERT INTO operations_core.${cfg.table}(organization_id,id,site_id,${cfg.key},${cfg.key}_key,name,created_by${extra?','+extra:''})
     VALUES($1,$2,$3,$4,$5,$6,$7${extra?',$8':''}) RETURNING ${cfg.columns}`,
     [ctx.organizationId,newId,siteId,code,key,name,ctx.subject,...(extra?[kind==='items'?input.unit:input.warehouseId]:[])])).rows[0]
    await auditDomain(sql,ctx.organizationId,ctx.subject,'stock:write',cfg.table,newId)
    return view(row)
   }),201)
  }catch(e){return domainFault(e)}
 }
}
