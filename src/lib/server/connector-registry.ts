import {randomUUID} from 'node:crypto'
import {ApiFault,apiError,apiSuccess,authorizedApi,readJsonObject,validId,type ApiDependencies} from './core-api'
import {requireSameOrigin,exactFields,plainText,normalizedKey,auditDomain,domainFault} from './crm-input'
import type {SqlExecutor} from './tenant-transaction'
import {documentScope} from './finance-documents'
import {CONNECTOR_KINDS,probeAdapter,type ConnectorKind,type SyntheticHealthAdapter, type ProbeResult} from './connector-contract'
type Deps=ApiDependencies&{allowedOrigin:string;syntheticAdapters?:Partial<Record<ConnectorKind,SyntheticHealthAdapter>>}
type Connector={id:string;kind:ConnectorKind;adapter:'unselected'|'synthetic';label:string}
type Probe={id:string;result:ProbeResult['result'];attempts:number;request_key:string;checked_at:Date|string}
const view=(r:Connector)=>({...r,connected:false,mode:r.adapter==='synthetic'?'synthetic QA':'not configured'})
async function requireActiveSite(sql:SqlExecutor,org:string,site:string){
 if(!(await sql.query('SELECT id FROM operations_core.site WHERE organization_id=$1 AND id=$2 AND active FOR SHARE',[org,site])).rows.length)throw new ApiFault(404)
}
export function createConnectorHandler(deps:Deps){
 return async(request:Request):Promise<Response>=>{
  if(!['GET','POST','PATCH'].includes(request.method))return apiError(405)
  try{
   const {siteId,id}=documentScope(request)
   if(request.method==='GET')return apiSuccess(await authorizedApi(request,{action:'integrations:manage'},deps,async(sql,ctx)=>{
    await requireActiveSite(sql,ctx.organizationId,siteId)
    const rows=(await sql.query<Connector>('SELECT id,kind,adapter,label FROM operations_core.connector_definition WHERE organization_id=$1 AND site_id=$2 AND ($3::text IS NULL OR id=$3) ORDER BY label_key,id LIMIT 100',[ctx.organizationId,siteId,id])).rows
    if(id&&!rows.length)throw new ApiFault(404)
    const probes=id?(await sql.query<Probe>('SELECT id,result,attempts,request_key,checked_at FROM operations_core.connector_probe WHERE organization_id=$1 AND site_id=$2 AND connector_id=$3 ORDER BY checked_at DESC,id LIMIT 100',[ctx.organizationId,siteId,id])).rows:[]
    return {connectors:rows.map(view),probes}
   }))
   requireSameOrigin(request,deps.allowedOrigin)
   const input=await readJsonObject(request)
   if(request.method==='POST'){
    if(id)throw new ApiFault(400)
    exactFields(input,['kind','adapter','label'])
    if(!CONNECTOR_KINDS.includes(input.kind as ConnectorKind)||input.adapter!=='unselected'&&input.adapter!=='synthetic')throw new ApiFault(400)
    const label=plainText(input.label,80)
    return apiSuccess(await authorizedApi(request,{action:'integrations:manage'},deps,async(sql,ctx)=>{
     await requireActiveSite(sql,ctx.organizationId,siteId)
     const row=(await sql.query<Connector>('INSERT INTO operations_core.connector_definition(organization_id,id,site_id,kind,adapter,label,label_key,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,kind,adapter,label',[ctx.organizationId,randomUUID(),siteId,input.kind,input.adapter,label,normalizedKey(label),ctx.subject])).rows[0]
     await auditDomain(sql,ctx.organizationId,ctx.subject,'integrations:manage','connector_definition',row.id)
     return view(row)
    }),201)
   }
   if(!id)throw new ApiFault(400)
   exactFields(input,['requestKey'])
   if(typeof input.requestKey!=='string'||!validId(input.requestKey)||input.requestKey.length<16)throw new ApiFault(400)
   const key=input.requestKey
   const result=await authorizedApi(request,{action:'integrations:manage'},deps,async(sql,ctx)=>{
    await requireActiveSite(sql,ctx.organizationId,siteId)
    const org=ctx.organizationId,connector=(await sql.query<Connector>('SELECT id,kind,adapter,label FROM operations_core.connector_definition WHERE organization_id=$1 AND site_id=$2 AND id=$3',[org,siteId,id])).rows[0]
    if(!connector)throw new ApiFault(404)
    const prev=(await sql.query<Probe>('SELECT id,result,attempts,request_key,checked_at FROM operations_core.connector_probe WHERE organization_id=$1 AND connector_id=$2 AND request_key=$3',[org,id,key])).rows[0]
    if(prev)return {probe:prev,mode:'synthetic QA only',connected:false,replay:true}
    // Exclusively synthetic read-only probes; never open a network connector inside DB transaction.
    const health=await probeAdapter(connector.adapter==='synthetic'?deps.syntheticAdapters?.[connector.kind]:undefined,{organizationId:org,siteId,connectorId:id,kind:connector.kind})
    const r=(await sql.query<Probe>('INSERT INTO operations_core.connector_probe(organization_id,id,site_id,connector_id,request_key,result,attempts,checked_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,result,attempts,request_key,checked_at',[org,randomUUID(),siteId,id,key,health.result,health.attempts,ctx.subject])).rows[0]
    await auditDomain(sql,org,ctx.subject,'integrations:manage','connector_probe',r.id)
    return {probe:r,mode:'synthetic QA only',connected:false,replay:false}
   })
   return apiSuccess(result,result.replay?200:201)
  }catch(e){return domainFault(e)}
 }
}
