import {ApiFault,apiError,apiSuccess,authorizedApi,readJsonObject,validId,type ApiDependencies} from './core-api'
import {requireSameOrigin,exactFields,plainText,domainFault} from './crm-input'
import {WORK_COLUMNS,workView,appendWorkHistory,type WorkOrderRow,type WorkStatus} from './work-planning'
import type {SqlExecutor} from './tenant-transaction'
type Deps=ApiDependencies&{allowedOrigin:string}
async function requireComplete(sql:SqlExecutor,org:string,id:string){
 const tasks=await sql.query<{status:string;has_evidence:boolean}>(`SELECT t.status,EXISTS(SELECT 1 FROM operations_core.work_evidence e
 WHERE e.organization_id=t.organization_id AND e.task_id=t.id AND e.order_revision>=t.evidence_min_revision) AS has_evidence
 FROM operations_core.work_task t WHERE t.organization_id=$1 AND t.order_id=$2`,[org,id])
 if(!tasks.rows.length||tasks.rows.some(t=>t.status!=='done'||!t.has_evidence))throw new ApiFault(409)
 if((await sql.query("SELECT id FROM operations_core.work_incident WHERE organization_id=$1 AND order_id=$2 AND status='open' LIMIT 1",[org,id])).rows.length)throw new ApiFault(409)
}
export function createWorkReviewHandler(deps:Deps){
 return async(request:Request):Promise<Response>=>{
  if(!['GET','POST'].includes(request.method))return apiError(405)
  try{
   const q=new URL(request.url).searchParams,siteId=q.get('siteId'),id=q.get('orderId')
   for(const k of q.keys())if(!['siteId','orderId'].includes(k)||q.getAll(k).length!==1)throw new ApiFault(400)
   if(!siteId||!validId(siteId)||!id||!validId(id))throw new ApiFault(400)
   if(request.method==='GET')return apiSuccess(await authorizedApi(request,{action:'work:evidence:read',siteId},deps,async(sql,ctx)=>{
    const org=ctx.organizationId
    const order=(await sql.query<WorkOrderRow>('SELECT '+WORK_COLUMNS+' FROM operations_core.work_order WHERE organization_id=$1 AND site_id=$2 AND id=$3',[org,siteId,id])).rows[0]
    if(!order)throw new ApiFault(404)
    const reviews=(await sql.query(`SELECT s.revision,s.submitted_by,s.reason,s.submitted_at,d.decision,d.decided_by,d.reason AS decision_reason,d.decided_at
    FROM operations_core.work_review_submission s LEFT JOIN operations_core.work_review_decision d ON d.organization_id=s.organization_id AND d.order_id=s.order_id AND d.submission_revision=s.revision
    WHERE s.organization_id=$1 AND s.order_id=$2 ORDER BY s.revision DESC LIMIT 100`,[org,id])).rows
    return {order:workView(order),reviews}
   }))
   requireSameOrigin(request,deps.allowedOrigin)
   const input=await readJsonObject(request),action=input.action
   if(action!=='submit'&&action!=='approve'&&action!=='reject'&&action!=='reopen')throw new ApiFault(400)
   const rework=action==='reject'||action==='reopen'
   exactFields(input,rework?['action','expectedRevision','reason','taskId']:['action','expectedRevision','reason'])
   if(!Number.isInteger(input.expectedRevision)||Number(input.expectedRevision)<1)throw new ApiFault(400)
   const reason=plainText(input.reason,500,5),taskId=input.taskId
   if(rework&&(typeof taskId!=='string'||!validId(taskId)))throw new ApiFault(400)
   const permission=action==='submit'?'work:write':'work:approve'
   return apiSuccess(await authorizedApi(request,{action:permission,siteId},deps,async(sql,ctx)=>{
    const org=ctx.organizationId
    const order=(await sql.query<WorkOrderRow>('SELECT '+WORK_COLUMNS+' FROM operations_core.work_order WHERE organization_id=$1 AND site_id=$2 AND id=$3 FOR UPDATE',[org,siteId,id])).rows[0]
    if(!order)throw new ApiFault(404)
    if(order.revision!==input.expectedRevision)throw new ApiFault(409)
    let status:WorkStatus
    const revision=order.revision+1
    if(action==='submit'){
     if(order.owner_membership_id!==ctx.membershipId)throw new ApiFault(403)
     if(order.status!=='in_progress')throw new ApiFault(409)
     await requireComplete(sql,org,id)
     await sql.query('INSERT INTO operations_core.work_review_submission(organization_id,order_id,site_id,revision,submitted_by,reason) VALUES($1,$2,$3,$4,$5,$6)',[org,id,siteId,revision,ctx.subject,reason])
     status='ready_review'
    }else{
     // Previous task execution and review submission are immutable; role changes
     // cannot turn an order contributor into its independent approver.
     if(order.owner_membership_id===ctx.membershipId||(await sql.query(`SELECT 1 FROM operations_core.work_task t WHERE t.organization_id=$1 AND t.order_id=$2 AND
     (t.assignee_membership_id=$3 OR EXISTS(SELECT 1 FROM operations_core.work_task_history h WHERE h.organization_id=t.organization_id AND h.task_id=t.id AND h.actor_subject=$4 AND h.status IN ('in_progress','done'))) LIMIT 1`,[org,id,ctx.membershipId,ctx.subject])).rows.length)throw new ApiFault(403)
     const submission=(await sql.query<{revision:number;submitted_by:string}>('SELECT revision,submitted_by FROM operations_core.work_review_submission WHERE organization_id=$1 AND order_id=$2 ORDER BY revision DESC LIMIT 1',[org,id])).rows[0]
     if(!submission)throw new ApiFault(409)
     if(submission.submitted_by===ctx.subject)throw new ApiFault(403)
     if(action==='reopen'){
      if(order.status!=='closed')throw new ApiFault(409)
     }else{
      if(order.status!=='ready_review'||submission.revision!==order.revision)throw new ApiFault(409)
      if(action==='approve')await requireComplete(sql,org,id)
      await sql.query('INSERT INTO operations_core.work_review_decision(organization_id,order_id,submission_revision,decision_revision,decision,decided_by,reason) VALUES($1,$2,$3,$4,$5,$6,$7)',[org,id,submission.revision,revision,action,ctx.subject,reason])
     }
     if(rework){
      const reset=(await sql.query<{assignee_membership_id:string}>("UPDATE operations_core.work_task SET status='todo',evidence_min_revision=$1 WHERE organization_id=$2 AND site_id=$3 AND order_id=$4 AND id=$5 AND status='done' RETURNING assignee_membership_id",[revision,org,siteId,id,taskId])).rows[0]
      if(!reset)throw new ApiFault(409)
      await sql.query("INSERT INTO operations_core.work_task_history(organization_id,task_id,order_revision,assignee_membership_id,status,actor_subject,reason) VALUES($1,$2,$3,$4,'todo',$5,$6)",[org,taskId,revision,reset.assignee_membership_id,ctx.subject,reason])
     }
     status=action==='approve'?'closed':'in_progress'
    }
    const saved=(await sql.query<WorkOrderRow>('UPDATE operations_core.work_order SET status=$1,revision=$2 WHERE organization_id=$3 AND id=$4 RETURNING '+WORK_COLUMNS,[status,revision,org,id])).rows[0]
    await appendWorkHistory(sql,org,ctx.subject,saved,action+': '+reason,permission)
    return {order:workView(saved)}
   }))
  }catch(error){return domainFault(error)}
 }
}
