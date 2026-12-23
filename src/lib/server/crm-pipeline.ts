import {randomUUID} from 'node:crypto'
import {ApiFault,apiError,apiSuccess,authorizedApi,readJsonObject,validId,type ApiDependencies} from './core-api'
import {requireSameOrigin,exactFields,plainText,auditDomain,domainFault} from './crm-input'
import {STAGES,canMove,type Stage} from '../operations/crm-pipeline'
import type {SqlExecutor} from './tenant-transaction'
type Deps=ApiDependencies&{allowedOrigin:string}
type Row={id:string;account_id:string;contact_id:string|null;owner_membership_id:string;title:string;stage:Stage;next_action:string|null;next_action_at:Date|string|null;revision:number}
const columns='id,account_id,contact_id,owner_membership_id,title,stage,next_action,next_action_at,revision'
const view=(r:Row)=>({id:r.id,accountId:r.account_id,contactId:r.contact_id,ownerMembershipId:r.owner_membership_id,title:r.title,stage:r.stage,nextAction:r.next_action,nextActionAt:r.next_action_at?new Date(r.next_action_at).toISOString():null,revision:r.revision})
function followup(stage:Stage,input:Record<string,unknown>){
 if(stage==='lost'){if(input.nextAction!==null||input.nextActionAt!==null)throw new ApiFault(400);return {action:null,at:null}}
 const action=plainText(input.nextAction,240),at=input.nextActionAt
 if(typeof at!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(at)||!Number.isFinite(Date.parse(at))||new Date(at).toISOString().slice(0,19)!==at.slice(0,19))throw new ApiFault(400)
 return {action,at:new Date(at).toISOString()}
}
async function verifyOwner(sql:SqlExecutor,org:string,siteId:string,id:string,now:Date){
 const r=await sql.query(`SELECT m.id FROM operations_core.membership m WHERE m.organization_id=$1 AND m.id=$2 AND m.active AND m.role='sales'
 AND (m.expires_at IS NULL OR m.expires_at>$4::timestamptz)
 AND (m.organization_wide OR EXISTS(SELECT 1 FROM operations_core.membership_site s WHERE s.organization_id=m.organization_id AND s.membership_id=m.id AND s.site_id=$3)) FOR SHARE`,[org,id,siteId,now.toISOString()])
 if(r.rows.length!==1)throw new ApiFault(404)
}
async function appendHistory(sql:SqlExecutor,org:string,actor:string,r:Row,reason:string){
 await sql.query(`INSERT INTO operations_core.crm_opportunity_history(organization_id,opportunity_id,revision,owner_membership_id,stage,title,next_action,next_action_at,actor_subject,reason)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,[org,r.id,r.revision,r.owner_membership_id,r.stage,r.title,r.next_action,r.next_action_at,actor,reason])
 await auditDomain(sql,org,actor,'crm:write','crm_opportunity',r.id)
}
export function createPipelineHandler(deps:Deps){
 return async(request:Request):Promise<Response>=>{
  if(!['GET','POST','PATCH'].includes(request.method))return apiError(405)
  try{
   const q=new URL(request.url).searchParams
   for(const k of q.keys())if(!['siteId','id','ownerId'].includes(k)||q.getAll(k).length!==1)throw new ApiFault(400)
   const siteId=q.get('siteId'),id=q.get('id'),ownerId=q.get('ownerId')
   if(!siteId||!validId(siteId)||(id!==null&&!validId(id))||(ownerId!==null&&!validId(ownerId)))throw new ApiFault(400)
   if(request.method==='GET'){
    if(id&&ownerId)throw new ApiFault(400)
    return apiSuccess(await authorizedApi(request,{action:'crm:read',siteId},deps,async(sql,ctx)=>{
     if(id){
      const row=(await sql.query<Row>('SELECT '+columns+' FROM operations_core.crm_opportunity WHERE organization_id=$1 AND site_id=$2 AND id=$3',[ctx.organizationId,siteId,id])).rows[0]
      if(!row)throw new ApiFault(404)
      const history=(await sql.query('SELECT revision,owner_membership_id,stage,title,next_action,next_action_at,actor_subject,reason,occurred_at FROM operations_core.crm_opportunity_history WHERE organization_id=$1 AND opportunity_id=$2 ORDER BY revision DESC LIMIT 100',[ctx.organizationId,id])).rows
      return {opportunity:view(row),history}
     }
     const rows=(await sql.query<Row>('SELECT '+columns+' FROM operations_core.crm_opportunity WHERE organization_id=$1 AND site_id=$2 AND ($3::text IS NULL OR owner_membership_id=$3) ORDER BY stage,next_action_at,id LIMIT 501',[ctx.organizationId,siteId,ownerId])).rows
     if(rows.length>500)throw new ApiFault(413)
     return {columns:STAGES.map(stage=>({stage,opportunities:rows.filter(r=>r.stage===stage).map(view)}))}
    }))
   }
   const create=request.method==='POST'
   if(ownerId!==null||(create?id!==null:id===null))throw new ApiFault(400)
   requireSameOrigin(request,deps.allowedOrigin)
   const input=await readJsonObject(request)
   exactFields(input,create?['accountId','contactId','ownerMembershipId','title','nextAction','nextActionAt']:['expectedRevision','ownerMembershipId','title','stage','nextAction','nextActionAt','reason'])
   const owner=input.ownerMembershipId,title=plainText(input.title),stage=create?'lead':input.stage
   if(typeof owner!=='string'||!validId(owner)||typeof stage!=='string'||!STAGES.includes(stage as Stage)||stage==='won')throw new ApiFault(400)
   if(create&&(typeof input.accountId!=='string'||!validId(input.accountId)||(input.contactId!==null&&(typeof input.contactId!=='string'||!validId(input.contactId)))))throw new ApiFault(400)
   if(!create&&(!Number.isInteger(input.expectedRevision)||Number(input.expectedRevision)<1))throw new ApiFault(400)
   const plan=followup(stage as Stage,input),reason=create?'Initial prospect':plainText(input.reason,240,3)
   const result=await authorizedApi(request,{action:'crm:write',siteId},deps,async(sql,ctx)=>{
    const org=ctx.organizationId
    await verifyOwner(sql,org,siteId,owner,(deps.now??(()=>new Date()))())
    const oppId=create?randomUUID():id!
    let r:Row
    if(create){
     if(!(await sql.query('SELECT id FROM operations_core.crm_account WHERE organization_id=$1 AND site_id=$2 AND id=$3 AND active FOR SHARE',[org,siteId,input.accountId])).rows.length)throw new ApiFault(404)
     if(input.contactId!==null&&!(await sql.query('SELECT id FROM operations_core.crm_contact WHERE organization_id=$1 AND site_id=$2 AND account_id=$3 AND id=$4 AND active FOR SHARE',[org,siteId,input.accountId,input.contactId])).rows.length)throw new ApiFault(404)
     r=(await sql.query<Row>(`INSERT INTO operations_core.crm_opportunity(organization_id,id,site_id,account_id,contact_id,owner_membership_id,title,stage,next_action,next_action_at)
     VALUES($1,$2,$3,$4,$5,$6,$7,'lead',$8,$9) RETURNING ${columns}`,[org,oppId,siteId,input.accountId,input.contactId,owner,title,plan.action,plan.at])).rows[0]
    }else{
     const current=(await sql.query<Row>('SELECT '+columns+' FROM operations_core.crm_opportunity WHERE organization_id=$1 AND site_id=$2 AND id=$3 FOR UPDATE',[org,siteId,oppId])).rows[0]
     if(!current)throw new ApiFault(404)
     if(current.revision!==input.expectedRevision||!canMove(current.stage,stage as Stage))throw new ApiFault(409)
     if(stage!=='lost'&&!(await sql.query('SELECT id FROM operations_core.crm_account WHERE organization_id=$1 AND site_id=$2 AND id=$3 AND active FOR SHARE',[org,siteId,current.account_id])).rows.length)throw new ApiFault(409)
     r=(await sql.query<Row>(`UPDATE operations_core.crm_opportunity SET owner_membership_id=$1,title=$2,stage=$3,next_action=$4,next_action_at=$5,revision=revision+1,updated_at=now()
     WHERE organization_id=$6 AND site_id=$7 AND id=$8 RETURNING ${columns}`,[owner,title,stage,plan.action,plan.at,org,siteId,oppId])).rows[0]
    }
    await appendHistory(sql,org,ctx.subject,r,reason)
    return view(r)
   })
   return apiSuccess(result,create?201:200)
  }catch(error){return domainFault(error)}
 }
}
