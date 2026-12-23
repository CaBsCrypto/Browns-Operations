import {createHash,randomUUID} from 'node:crypto'
import {ApiFault,apiError,apiSuccess,authorizedApi,readJsonObject,validId,type ApiDependencies} from './core-api'
import {requireSameOrigin,exactFields,plainText,auditDomain,domainFault} from './crm-input'
import {WORK_COLUMNS,workView,appendWorkHistory,type WorkOrderRow} from './work-planning'
import type {SqlExecutor} from './tenant-transaction'
type Deps=ApiDependencies&{allowedOrigin:string}
type IncidentRow={id:string;title:string;reason:string;raised_by:string;created_at:Date|string;status:'open'|'resolved';resolved_by:string|null;resolution:string|null;resolved_at:Date|string|null}
type EvidenceRow={id:string;task_id:string;filename:string;mime_type:string;content_digest:string;size:number;created_by:string;created_at:Date|string}
const meta='id,task_id,filename,mime_type,content_digest,octet_length(content) AS size,created_by,created_at'
function scope(request:Request,selector:'evidenceId'|'incidentId'){
 const q=new URL(request.url).searchParams,siteId=q.get('siteId'),orderId=q.get('orderId'),id=q.get(selector)
 for(const k of q.keys())if(!['siteId','orderId',selector].includes(k)||q.getAll(k).length!==1)throw new ApiFault(400)
 if(!siteId||!validId(siteId)||!orderId||!validId(orderId)||(id!==null&&!validId(id)))throw new ApiFault(400)
 return {siteId,orderId,id}
}
async function orderScope(sql:SqlExecutor,org:string,siteId:string,id:string,lock=false){
 const order=(await sql.query<WorkOrderRow&{blocked_from:'planned'|'assigned'|'in_progress'|null}>('SELECT '+WORK_COLUMNS+',blocked_from FROM operations_core.work_order WHERE organization_id=$1 AND site_id=$2 AND id=$3'+(lock?' FOR UPDATE':''),[org,siteId,id])).rows[0]
 if(!order)throw new ApiFault(404)
 return order
}
export function createWorkEvidenceHandler(deps:Deps){
 return async(request:Request):Promise<Response>=>{
  if(!['GET','POST'].includes(request.method))return apiError(405)
  try{
   const {siteId,orderId,id}=scope(request,'evidenceId')
   if(request.method==='GET'){
    const result=await authorizedApi(request,{action:'work:evidence:read',siteId},deps,async(sql,ctx)=>{
     await orderScope(sql,ctx.organizationId,siteId,orderId)
     if(id){
      const row=(await sql.query<{filename:string;content:string}>('SELECT filename,content FROM operations_core.work_evidence WHERE organization_id=$1 AND site_id=$2 AND order_id=$3 AND id=$4',[ctx.organizationId,siteId,orderId,id])).rows[0]
      if(!row)throw new ApiFault(404)
      return {file:row}
     }
     const evidence=(await sql.query<EvidenceRow>('SELECT '+meta+' FROM operations_core.work_evidence WHERE organization_id=$1 AND site_id=$2 AND order_id=$3 ORDER BY created_at,id LIMIT 100',[ctx.organizationId,siteId,orderId])).rows
     return {evidence}
    })
    if('file'in result&&result.file)return new Response(result.file.content,{headers:{'content-type':'text/plain; charset=utf-8','content-disposition':'attachment; filename="'+result.file.filename+'"','cache-control':'no-store','x-content-type-options':'nosniff'}})
    return apiSuccess(result)
   }
   if(id!==null)throw new ApiFault(400)
   requireSameOrigin(request,deps.allowedOrigin)
   const input=await readJsonObject(request,24_000)
   exactFields(input,['taskId','filename','mimeType','content'])
   const {taskId,filename,mimeType,content}=input
   if(typeof taskId!=='string'||!validId(taskId)||typeof filename!=='string'||! /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}\.txt$/.test(filename)||mimeType!=='text/plain'||typeof content!=='string'||!content.trim()||Buffer.byteLength(content,'utf8')>16384||content.includes('\0'))throw new ApiFault(400)
   const evidence=await authorizedApi(request,{action:'work:write',siteId},deps,async(sql,ctx)=>{
    const org=ctx.organizationId,order=await orderScope(sql,org,siteId,orderId,true)
    if(!['in_progress','blocked'].includes(order.status))throw new ApiFault(409)
    const task=(await sql.query<{assignee_membership_id:string|null}>('SELECT assignee_membership_id FROM operations_core.work_task WHERE organization_id=$1 AND site_id=$2 AND order_id=$3 AND id=$4',[org,siteId,orderId,taskId])).rows[0]
    if(!task)throw new ApiFault(404)
    if(order.owner_membership_id!==ctx.membershipId&&task.assignee_membership_id!==ctx.membershipId)throw new ApiFault(403)
    const evidenceId=randomUUID(),digest=createHash('sha256').update(content).digest('hex')
    const row=(await sql.query<EvidenceRow>(`INSERT INTO operations_core.work_evidence(organization_id,id,order_id,site_id,task_id,filename,mime_type,content,content_digest,created_by,order_revision)
    VALUES($1,$2,$3,$4,$5,$6,'text/plain',$7,$8,$9,$10) RETURNING ${meta}`,[org,evidenceId,orderId,siteId,taskId,filename,content,digest,ctx.subject,order.revision])).rows[0]
    await auditDomain(sql,org,ctx.subject,'work:write','work_evidence',evidenceId)
    return row
   })
   return apiSuccess(evidence,201)
  }catch(error){return domainFault(error)}
 }
}
export function createWorkIncidentHandler(deps:Deps){
 return async(request:Request):Promise<Response>=>{
  if(!['GET','POST','PATCH'].includes(request.method))return apiError(405)
  try{
   const {siteId,orderId,id}=scope(request,'incidentId')
   if(request.method==='GET'){
    if(id!==null)throw new ApiFault(400)
    return apiSuccess(await authorizedApi(request,{action:'work:evidence:read',siteId},deps,async(sql,ctx)=>{
     await orderScope(sql,ctx.organizationId,siteId,orderId)
     const incidents=(await sql.query<IncidentRow>('SELECT id,title,reason,raised_by,created_at,status,resolved_by,resolution,resolved_at FROM operations_core.work_incident WHERE organization_id=$1 AND site_id=$2 AND order_id=$3 ORDER BY created_at,id LIMIT 100',[ctx.organizationId,siteId,orderId])).rows
     return {incidents}
    }))
   }
   requireSameOrigin(request,deps.allowedOrigin)
   const create=request.method==='POST'
   if(create?id!==null:id===null)throw new ApiFault(400)
   const input=await readJsonObject(request)
   exactFields(input,create?['expectedRevision','title','reason']:['expectedRevision','resolution'])
   if(!Number.isInteger(input.expectedRevision)||Number(input.expectedRevision)<1)throw new ApiFault(400)
   const label=create?plainText(input.title):null,reason=plainText(create?input.reason:input.resolution,500,5)
   const result=await authorizedApi(request,{action:'work:write',siteId},deps,async(sql,ctx)=>{
    const org=ctx.organizationId,order=await orderScope(sql,org,siteId,orderId,true)
    if(order.revision!==input.expectedRevision||!['planned','assigned','in_progress','blocked'].includes(order.status))throw new ApiFault(409)
    const owner=order.owner_membership_id===ctx.membershipId
    if(create&&!owner&&!(await sql.query('SELECT id FROM operations_core.work_task WHERE organization_id=$1 AND order_id=$2 AND assignee_membership_id=$3 LIMIT 1',[org,orderId,ctx.membershipId])).rows.length)throw new ApiFault(403)
    if(!create&&!owner)throw new ApiFault(403)
    let status=order.status,blockedFrom=order.blocked_from
    const incidentId=create?randomUUID():id!
    if(create){
     await sql.query("INSERT INTO operations_core.work_incident(organization_id,id,order_id,site_id,title,reason,raised_by) VALUES($1,$2,$3,$4,$5,$6,$7)",[org,incidentId,orderId,siteId,label,reason,ctx.subject])
     if(order.status!=='blocked'){
      blockedFrom=order.status as 'planned'|'assigned'|'in_progress';status='blocked'
     }
    }else{
     if(order.status!=='blocked'||!blockedFrom)throw new ApiFault(409)
     const row=await sql.query("UPDATE operations_core.work_incident SET status='resolved',resolved_by=$1,resolution=$2,resolved_at=now() WHERE organization_id=$3 AND site_id=$4 AND order_id=$5 AND id=$6 AND status='open' RETURNING id",[ctx.subject,reason,org,siteId,orderId,incidentId])
     if(!row.rows.length)throw new ApiFault(404)
     if(!(await sql.query("SELECT id FROM operations_core.work_incident WHERE organization_id=$1 AND order_id=$2 AND status='open' LIMIT 1",[org,orderId])).rows.length){status=blockedFrom;blockedFrom=null}
    }
    const saved=(await sql.query<WorkOrderRow>('UPDATE operations_core.work_order SET status=$1,blocked_from=$2,revision=revision+1 WHERE organization_id=$3 AND id=$4 RETURNING '+WORK_COLUMNS,[status,blockedFrom,org,orderId])).rows[0]
    await appendWorkHistory(sql,org,ctx.subject,saved,create?'Incident opened':'Incident resolved')
    await auditDomain(sql,org,ctx.subject,'work:write','work_incident',incidentId)
    return {order:workView(saved),incidentId,status:create?'open':'resolved'}
   })
   return apiSuccess(result,create?201:200)
  }catch(error){return domainFault(error)}
 }
}
