import {randomUUID} from 'node:crypto'
import {ApiFault,apiError,apiSuccess,authorizedApi,readJsonObject,validId,type ApiDependencies} from './core-api'
import {requireSameOrigin,exactFields,plainText,auditDomain,domainFault} from './crm-input'
import type {SqlExecutor} from './tenant-transaction'
type Deps=ApiDependencies&{allowedOrigin:string}
export type WorkStatus='confirmed'|'planned'|'assigned'|'in_progress'|'blocked'|'ready_review'|'closed'
export type WorkOrderRow={id:string;account_id:string;opportunity_id:string;quote_id:string;quote_revision:number;currency:string;total_minor:string;status:WorkStatus;revision:number;owner_membership_id:string|null;due_at:Date|string|null}
type TaskRow={id:string;title:string;due_at:Date|string;assignee_membership_id:string|null;status:'todo'|'in_progress'|'done'}
export const WORK_COLUMNS='id,account_id,opportunity_id,quote_id,quote_revision,currency,total_minor::text,status,revision,owner_membership_id,due_at'
const TASK_COLUMNS='id,title,due_at,assignee_membership_id,status'
// Work view intentionally excludes commercial totals. Sales/finance must use
// their own authorized projections rather than leaking pricing to all work roles.
export const workView=(r:WorkOrderRow)=>({id:r.id,accountId:r.account_id,opportunityId:r.opportunity_id,status:r.status,revision:r.revision,ownerMembershipId:r.owner_membership_id,dueAt:r.due_at?new Date(r.due_at).toISOString():null})
const taskView=(r:TaskRow)=>({id:r.id,title:r.title,dueAt:new Date(r.due_at).toISOString(),assigneeMembershipId:r.assignee_membership_id,status:r.status})
function deadline(value:unknown,now:Date):string{
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)||!Number.isFinite(Date.parse(value))||
  new Date(value).toISOString().slice(0,19)!==value.slice(0,19)||Date.parse(value)<=now.getTime())throw new ApiFault(400)
 return new Date(value).toISOString()
}
export async function verifyOperationsMember(sql:SqlExecutor,org:string,siteId:string,id:string,now:Date){
 const member=await sql.query(`SELECT m.id FROM operations_core.membership m WHERE m.organization_id=$1 AND m.id=$2 AND m.active AND m.role='operations' AND (m.expires_at IS NULL OR m.expires_at>$4::timestamptz)
 AND (m.organization_wide OR EXISTS(SELECT 1 FROM operations_core.membership_site s WHERE s.organization_id=m.organization_id AND s.membership_id=m.id AND s.site_id=$3)) FOR SHARE`,[org,id,siteId,now.toISOString()])
 if(member.rows.length!==1)throw new ApiFault(404)
}
export async function appendWorkHistory(sql:SqlExecutor,org:string,actor:string,order:WorkOrderRow,reason:string,action:'work:write'|'work:approve'='work:write'){
 await sql.query('INSERT INTO operations_core.work_order_history(organization_id,order_id,revision,status,actor_subject,reason) VALUES($1,$2,$3,$4,$5,$6)',[org,order.id,order.revision,order.status,actor,reason])
 await auditDomain(sql,org,actor,action,'work_order',order.id)
}
export function createWorkPlanningHandler(deps:Deps){
 return async(request:Request):Promise<Response>=>{
  if(!['GET','POST','PATCH'].includes(request.method))return apiError(405)
  try{
   const q=new URL(request.url).searchParams,siteId=q.get('siteId'),id=q.get('id'),taskId=q.get('taskId')
   for(const k of q.keys())if(!['siteId','id','taskId'].includes(k)||q.getAll(k).length!==1)throw new ApiFault(400)
   if(!siteId||!validId(siteId)||(id!==null&&!validId(id))||(taskId!==null&&!validId(taskId)))throw new ApiFault(400)
   if(request.method==='GET'){
    if(taskId!==null)throw new ApiFault(400)
    return apiSuccess(await authorizedApi(request,{action:'work:read',siteId},deps,async(sql,ctx)=>{
     if(!id){
      const rows=(await sql.query<WorkOrderRow>('SELECT '+WORK_COLUMNS+' FROM operations_core.work_order WHERE organization_id=$1 AND site_id=$2 ORDER BY created_at,id LIMIT 200',[ctx.organizationId,siteId])).rows
      return {orders:rows.map(workView)}
     }
     const order=(await sql.query<WorkOrderRow>('SELECT '+WORK_COLUMNS+' FROM operations_core.work_order WHERE organization_id=$1 AND site_id=$2 AND id=$3',[ctx.organizationId,siteId,id])).rows[0]
     if(!order)throw new ApiFault(404)
     const tasks=(await sql.query<TaskRow>('SELECT '+TASK_COLUMNS+' FROM operations_core.work_task WHERE organization_id=$1 AND site_id=$2 AND order_id=$3 ORDER BY id LIMIT 100',[ctx.organizationId,siteId,id])).rows
     const history=(await sql.query('SELECT revision,status,actor_subject,reason,occurred_at FROM operations_core.work_order_history WHERE organization_id=$1 AND order_id=$2 ORDER BY revision DESC LIMIT 100',[ctx.organizationId,id])).rows
     return {order:workView(order),tasks:tasks.map(taskView),history}
    }))
   }
   const plan=request.method==='POST'
   if(!id||(plan?taskId!==null:taskId===null))throw new ApiFault(400)
   requireSameOrigin(request,deps.allowedOrigin)
   const input=await readJsonObject(request,32_000)
   if(!Number.isInteger(input.expectedRevision)||Number(input.expectedRevision)<1)throw new ApiFault(400)
   const clock=deps.now??(()=>new Date())
   if(plan){
    exactFields(input,['expectedRevision','ownerMembershipId','dueAt','tasks'])
    const owner=input.ownerMembershipId,due=deadline(input.dueAt,clock())
    if(typeof owner!=='string'||!validId(owner)||!Array.isArray(input.tasks)||input.tasks.length<1||input.tasks.length>30)throw new ApiFault(400)
    const tasks=input.tasks.map(t=>{
     if(!t||typeof t!=='object'||Array.isArray(t))throw new ApiFault(400)
     exactFields(t,['title','dueAt']);const dueAt=deadline(t.dueAt,clock());if(dueAt>due)throw new ApiFault(400)
     return {id:randomUUID(),title:plainText(t.title),dueAt}
    })
    const result=await authorizedApi(request,{action:'work:write',siteId},deps,async(sql,ctx)=>{
     const org=ctx.organizationId
     const order=(await sql.query<WorkOrderRow>('SELECT '+WORK_COLUMNS+' FROM operations_core.work_order WHERE organization_id=$1 AND site_id=$2 AND id=$3 FOR UPDATE',[org,siteId,id])).rows[0]
     if(!order)throw new ApiFault(404)
     if(order.revision!==input.expectedRevision||order.status!=='confirmed')throw new ApiFault(409)
     await verifyOperationsMember(sql,org,siteId,owner,clock())
     const saved=(await sql.query<WorkOrderRow>('UPDATE operations_core.work_order SET owner_membership_id=$1,due_at=$2,status=\'planned\',revision=revision+1 WHERE organization_id=$3 AND id=$4 RETURNING '+WORK_COLUMNS,[owner,due,org,id])).rows[0]
     for(const task of tasks){
      await sql.query('INSERT INTO operations_core.work_task(organization_id,id,order_id,site_id,title,due_at) VALUES($1,$2,$3,$4,$5,$6)',[org,task.id,id,siteId,task.title,task.dueAt])
      await sql.query("INSERT INTO operations_core.work_task_history(organization_id,task_id,order_revision,status,actor_subject,reason) VALUES($1,$2,$3,'todo',$4,'Task planned')",[org,task.id,saved.revision,ctx.subject])
     }
     await appendWorkHistory(sql,org,ctx.subject,saved,'Work planned')
     return {order:workView(saved),tasks:tasks.map(t=>({...t,assigneeMembershipId:null,status:'todo'}))}
    })
    return apiSuccess(result)
   }
   const action=input.action
   if(!['assign','start','complete'].includes(String(action)))throw new ApiFault(400)
   exactFields(input,action==='assign'?['expectedRevision','action','assigneeMembershipId','reason']:['expectedRevision','action','reason'])
   if(action==='assign'&&(typeof input.assigneeMembershipId!=='string'||!validId(input.assigneeMembershipId)))throw new ApiFault(400)
   const reason=plainText(input.reason,240,3)
   const result=await authorizedApi(request,{action:'work:write',siteId},deps,async(sql,ctx)=>{
    const org=ctx.organizationId
    const order=(await sql.query<WorkOrderRow>('SELECT '+WORK_COLUMNS+' FROM operations_core.work_order WHERE organization_id=$1 AND site_id=$2 AND id=$3 FOR UPDATE',[org,siteId,id])).rows[0]
    if(!order)throw new ApiFault(404)
    if(order.revision!==input.expectedRevision||!['planned','assigned','in_progress'].includes(order.status))throw new ApiFault(409)
    const task=(await sql.query<TaskRow>('SELECT '+TASK_COLUMNS+' FROM operations_core.work_task WHERE organization_id=$1 AND site_id=$2 AND order_id=$3 AND id=$4 FOR UPDATE',[org,siteId,id,taskId])).rows[0]
    if(!task)throw new ApiFault(404)
    let orderStatus=order.status,taskStatus=task.status,assignee=task.assignee_membership_id
    if(action==='assign'){
     if(task.status!=='todo')throw new ApiFault(409)
     assignee=input.assigneeMembershipId as string
     await verifyOperationsMember(sql,org,siteId,assignee,clock())
    }else{
     if(task.assignee_membership_id!==ctx.membershipId)throw new ApiFault(403)
     if(action==='start'){if(task.status!=='todo'||!['assigned','in_progress'].includes(order.status))throw new ApiFault(409);taskStatus='in_progress';orderStatus='in_progress'}
     else {if(task.status!=='in_progress'||order.status!=='in_progress')throw new ApiFault(409);taskStatus='done'}
    }
    const changed=(await sql.query<TaskRow>('UPDATE operations_core.work_task SET assignee_membership_id=$1,status=$2 WHERE organization_id=$3 AND id=$4 RETURNING '+TASK_COLUMNS,[assignee,taskStatus,org,taskId])).rows[0]
    if(action==='assign'&&order.status==='planned'&&!(await sql.query('SELECT id FROM operations_core.work_task WHERE organization_id=$1 AND order_id=$2 AND assignee_membership_id IS NULL LIMIT 1',[org,id])).rows.length)orderStatus='assigned'
    const saved=(await sql.query<WorkOrderRow>('UPDATE operations_core.work_order SET status=$1,revision=revision+1 WHERE organization_id=$2 AND id=$3 RETURNING '+WORK_COLUMNS,[orderStatus,org,id])).rows[0]
    await sql.query('INSERT INTO operations_core.work_task_history(organization_id,task_id,order_revision,assignee_membership_id,status,actor_subject,reason) VALUES($1,$2,$3,$4,$5,$6,$7)',[org,taskId,saved.revision,assignee,taskStatus,ctx.subject,reason])
    await appendWorkHistory(sql,org,ctx.subject,saved,reason)
    return {order:workView(saved),task:taskView(changed)}
   })
   return apiSuccess(result)
  }catch(error){return domainFault(error)}
 }
}
