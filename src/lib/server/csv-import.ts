import {createHash,randomUUID} from 'node:crypto'
import {ApiFault,apiError,apiSuccess,authorizedApi,readJsonObject,validId,type ApiDependencies} from './core-api'
import {requireSameOrigin,exactFields,plainText,normalizedKey,auditDomain,domainFault} from './crm-input'
import {documentScope} from './finance-documents'
import {parseCsv,CsvError} from '../integrations/csv'
import {isUnit} from '../inventory/quantity'
import type {Action} from '../core/authorization'
import type {SqlExecutor} from './tenant-transaction'
type Deps=ApiDependencies&{allowedOrigin:string}
type Kind='employees'|'accounts'|'items'
const fields={employees:['code','displayName'],accounts:['name','reference'],items:['sku','name','unit']} as const
const actions:Record<Kind,Action>={employees:'people:manage',accounts:'crm:write',items:'stock:write'}
type Row={line:number;values:Record<string,string>;keys:string[];error?:string}
function validate(kind:Kind,csv:unknown,mapping:unknown):Row[]{
 if(typeof csv!=='string'||Buffer.byteLength(csv)>32000||!mapping||typeof mapping!=='object'||Array.isArray(mapping))throw new ApiFault(400)
 const map=mapping as Record<string,unknown>;exactFields(map,fields[kind])
 let parsed:string[][];try{parsed=parseCsv(csv)}catch(e){if(e instanceof CsvError)throw new ApiFault(400);throw e}
 const [header,...body]=parsed
 if(header.length!==fields[kind].length||new Set(header).size!==header.length||header.some(h=>!h||/^[\s]*[=+@-]/.test(h)))throw new ApiFault(400)
 const indexes=fields[kind].map(f=>typeof map[f]==='string'?header.indexOf(map[f] as string):-1)
 if(indexes.some(i=>i<0)||new Set(indexes).size!==header.length)throw new ApiFault(400)
 const seen=new Set<string>()
 return body.map((cells,i)=>{
  const values:Record<string,string>={},row:Row={line:i+2,values,keys:[]}
  try{
   if(cells.length!==header.length)throw new ApiFault(400)
   for(const [j,k] of fields[kind].entries()){
    const v=cells[indexes[j]]
    // Reject formula-like fields, including leading whitespace. CSV isn't executed.
    if(/^[\s]*[=+@-]/.test(v))throw new ApiFault(400)
    values[k]=kind==='accounts'&&k==='reference'&&!v.trim()?'':plainText(v,k==='displayName'?120:k==='code'||k==='sku'||k==='reference'?64:k==='unit'?16:kind==='items'?160:120)
   }
   if(kind==='employees'){if(!validId(values.code))throw new ApiFault(400);row.keys=['code:'+values.code]}
   if(kind==='accounts')row.keys=['name:'+normalizedKey(values.name),...(values.reference?['ref:'+normalizedKey(values.reference)]:[])]
   if(kind==='items'){if(!isUnit(values.unit))throw new ApiFault(400);row.keys=['sku:'+normalizedKey(values.sku)]}
   if(row.keys.some(k=>seen.has(k)))row.error='duplicate_in_file'
   row.keys.forEach(k=>seen.add(k))
  }catch(e){if(!(e instanceof ApiFault))throw e;row.error='invalid_row'}
  return row
 })
}
async function checkRows(sql:SqlExecutor,org:string,site:string,kind:Kind,rows:Row[]){
 const checked=[]
 for(const row of rows){
  let error=row.error
  if(!error){
   const v=row.values
   const existing=kind==='employees'?await sql.query('SELECT 1 FROM operations_core.employee WHERE organization_id=$1 AND employee_code=$2',[org,v.code]):
   kind==='accounts'?await sql.query('SELECT 1 FROM operations_core.crm_account WHERE organization_id=$1 AND site_id=$2 AND (name_key=$3 OR reference_key=$4)',[org,site,normalizedKey(v.name),v.reference?normalizedKey(v.reference):null]):
   await sql.query('SELECT 1 FROM operations_core.inventory_item WHERE organization_id=$1 AND site_id=$2 AND sku_key=$3',[org,site,normalizedKey(v.sku)])
   if(existing.rows.length)error='duplicate_existing'
  }
  checked.push({line:row.line,status:error??'ready'})
 }
 return checked
}
export function createCsvImportHandler(deps:Deps){
 return async(request:Request):Promise<Response>=>{
  if(request.method!=='POST')return apiError(405)
  try{
   const {siteId,id,q}=documentScope(request,['kind','mode'])
   const kind=q.get('kind'),mode=q.get('mode')
   if(id||kind!=='employees'&&kind!=='accounts'&&kind!=='items'||mode!=='preview'&&mode!=='commit')throw new ApiFault(400)
   requireSameOrigin(request,deps.allowedOrigin)
   const input=await readJsonObject(request,64000)
   exactFields(input,mode==='preview'?['csv','mapping']:['csv','mapping','previewDigest','confirmed'])
   const rows=validate(kind,input.csv,input.mapping),action=actions[kind]
   const result=await authorizedApi(request,{action,siteId},deps,async(sql,ctx)=>{
    const org=ctx.organizationId,digest=createHash('sha256').update(JSON.stringify([org,siteId,ctx.subject,kind,rows])).digest('hex')
    if(mode==='preview'){
     const report=await checkRows(sql,org,siteId,kind,rows)
     return {previewDigest:digest,report,ready:report.every(r=>r.status==='ready'),importedCount:0}
    }
    if(input.confirmed!==true||input.previewDigest!==digest)throw new ApiFault(400)
    const prev=(await sql.query<{id:string;imported_count:number}>('SELECT id,imported_count FROM operations_core.csv_import_batch WHERE organization_id=$1 AND site_id=$2 AND kind=$3 AND request_digest=$4',[org,siteId,kind,digest])).rows[0]
    if(prev)return {batchId:prev.id,importedCount:prev.imported_count,replay:true}
    const report=await checkRows(sql,org,siteId,kind,rows)
    if(report.some(r=>r.status!=='ready'))throw new ApiFault(409)
    const batchId=randomUUID()
    for(const row of rows){
     const v=row.values,newId=randomUUID()
     if(kind==='employees')await sql.query('INSERT INTO operations_core.employee(organization_id,id,site_id,employee_code,display_name,membership_id) VALUES($1,$2,$3,$4,$5,NULL)',[org,newId,siteId,v.code,v.displayName])
     if(kind==='accounts')await sql.query('INSERT INTO operations_core.crm_account(organization_id,id,site_id,name,name_key,reference,reference_key) VALUES($1,$2,$3,$4,$5,$6,$7)',[org,newId,siteId,v.name,normalizedKey(v.name),v.reference||null,v.reference?normalizedKey(v.reference):null])
     if(kind==='items')await sql.query('INSERT INTO operations_core.inventory_item(organization_id,id,site_id,sku,sku_key,name,unit,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[org,newId,siteId,v.sku,normalizedKey(v.sku),v.name,v.unit,ctx.subject])
     await auditDomain(sql,org,ctx.subject,action,kind==='employees'?'employee':kind==='accounts'?'crm_account':'inventory_item',newId)
    }
    await sql.query('INSERT INTO operations_core.csv_import_batch(organization_id,id,site_id,kind,request_digest,imported_by,imported_count) VALUES($1,$2,$3,$4,$5,$6,$7)',[org,batchId,siteId,kind,digest,ctx.subject,rows.length])
    await auditDomain(sql,org,ctx.subject,action,'csv_import_batch',batchId)
    return {batchId,importedCount:rows.length,replay:false}
   })
   return apiSuccess(result,mode==='commit'&&'replay'in result&&!result.replay?201:200)
  }catch(e){return domainFault(e)}
 }
}
