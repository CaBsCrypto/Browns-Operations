import {randomUUID} from 'node:crypto'
import {ApiFault,apiError,apiSuccess,authorizedApi,mapApiError,readJsonObject,validId,type ApiDependencies} from './core-api'
import type {SqlExecutor} from './tenant-transaction'
type Deps=ApiDependencies&{allowedOrigin:string}
type RequestRow={id:string;event_id:string;employee_id:string;site_id:string;requested_by:string;proposed_at:Date|string;reason:string;created_at:Date|string;
 decision:'approved'|'rejected'|null;decided_by:string|null;decision_reason:string|null;decided_at:Date|string|null}
const asIso=(v:Date|string)=>new Date(v).toISOString()
function view(r:RequestRow){
 return {id:r.id,eventId:r.event_id,employeeId:r.employee_id,siteId:r.site_id,requestedBy:r.requested_by,proposedAt:asIso(r.proposed_at),
  reason:r.reason,createdAt:asIso(r.created_at),status:r.decision??'pending',
  decision:r.decision?{status:r.decision,decidedBy:r.decided_by,reason:r.decision_reason,decidedAt:r.decided_at?asIso(r.decided_at):null}:null}
}
function reason(value:unknown):string{
 if(typeof value!=='string'||value.trim().length<5||value.trim().length>500||/[\u0000-\u001f\u007f]/.test(value))throw new ApiFault(400)
 return value.trim()
}
function proposed(value:unknown,clock:Date):string{
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)||!Number.isFinite(Date.parse(value))||
 new Date(value).toISOString().slice(0,19)!==value.slice(0,19)||Date.parse(value)>clock.getTime()+5*60_000)throw new ApiFault(400)
 return new Date(value).toISOString()
}
function origin(request:Request,configured:string){
 let o:string;try{o=new URL(configured).origin}catch{throw new ApiFault(503)}
 if(!o.startsWith('https://')||request.headers.get('origin')!==o||request.headers.get('sec-fetch-site')==='cross-site')throw new ApiFault(403)
}
function keys(input:Record<string,unknown>,expected:string[]){
 if(Object.keys(input).length!==expected.length||Object.keys(input).some(k=>!expected.includes(k)))throw new ApiFault(400)
}
async function audit(sql:SqlExecutor,org:string,actor:string,id:string,kind:'attendance:self'|'attendance:review'){
 await sql.query(`INSERT INTO operations_core.audit_event(organization_id,id,actor_subject,action,resource_type,resource_id,outcome,occurred_at,correlation_id)
 VALUES($1,$2,$3,$4,'attendance_correction',$5,'allowed',now(),$6)`,[org,randomUUID(),actor,kind,id,randomUUID()])
}
const projection=`r.id,r.event_id,r.employee_id,r.site_id,r.requested_by,r.proposed_at,r.reason,r.created_at,
 d.decision,d.decided_by,d.reason AS decision_reason,d.decided_at`
const join='operations_core.attendance_correction_request r LEFT JOIN operations_core.attendance_correction_decision d ON d.organization_id=r.organization_id AND d.request_id=r.id'
export function createCorrectionHandler(deps:Deps){
 return async(request:Request):Promise<Response>=>{
  if(!['GET','POST','PATCH'].includes(request.method))return apiError(405)
  try{
   const q=new URL(request.url).searchParams,mode=q.get('mode'),siteId=q.get('siteId'),eventId=q.get('eventId'),id=q.get('id')
   const decide=request.method==='PATCH',create=request.method==='POST'
   if(!siteId||!validId(siteId)||(mode!=='self'&&mode!=='review')||q.size!==3||
    (decide?(mode!=='review'||!id||!validId(id)||eventId!==null):(!eventId||!validId(eventId)||id!==null)))throw new ApiFault(400)
   if(request.method!=='GET')origin(request,deps.allowedOrigin)
   const session=await deps.sessions.readVerifiedSession(request)
   if(!session)throw new ApiFault(401)
   const fixedDeps={...deps,sessions:{readVerifiedSession:async()=>session}}
   const intent=mode==='self'?{action:'attendance:self' as const,siteId,targetSubject:session.subject}:{action:'attendance:review' as const,siteId}
   if(decide){
    const input=await readJsonObject(request);keys(input,['decision','reason'])
    if(input.decision!=='approved'&&input.decision!=='rejected')throw new ApiFault(400)
    const justification=reason(input.reason)
    const result=await authorizedApi(request,intent,fixedDeps,async(sql,ctx)=>{
     const r=(await sql.query<RequestRow>(`SELECT ${projection} FROM ${join} WHERE r.organization_id=$1 AND r.site_id=$2 AND r.id=$3`,[ctx.organizationId,siteId,id])).rows[0]
     if(!r)throw new ApiFault(404)
     if(r.requested_by===ctx.subject)throw new ApiFault(403)
     if(r.decision!==null)throw new ApiFault(409)
     await sql.query('INSERT INTO operations_core.attendance_correction_decision(organization_id,request_id,decided_by,decision,reason) VALUES($1,$2,$3,$4,$5)',
      [ctx.organizationId,id,ctx.subject,input.decision,justification])
     await audit(sql,ctx.organizationId,ctx.subject,r.id,'attendance:review')
     const saved=(await sql.query<RequestRow>(`SELECT ${projection} FROM ${join} WHERE r.organization_id=$1 AND r.id=$2`,[ctx.organizationId,id])).rows[0]
     return view(saved)
    })
    return apiSuccess(result)
   }
   const input=create?await readJsonObject(request):null
   if(input)keys(input,['proposedAt','reason'])
   const correction=input?{proposedAt:proposed(input.proposedAt,(deps.now??(()=>new Date()))()),reason:reason(input.reason)}:null
   const result=await authorizedApi(request,intent,fixedDeps,async(sql,ctx)=>{
    const org=ctx.organizationId
    // Verify the stored event and the employee link. Lock employee for
    // creation only, so concurrent requests cannot create two pending proposals.
    const e=(await sql.query<{id:string;employee_id:string;received_at:Date|string}>(`SELECT a.id,a.employee_id,a.received_at FROM operations_core.attendance_event a JOIN operations_core.employee e
     ON e.organization_id=a.organization_id AND e.id=a.employee_id AND e.site_id=a.site_id
     WHERE a.organization_id=$1 AND a.site_id=$2 AND a.id=$3${mode==='self'?' AND e.membership_id=$4':''}${create?' FOR UPDATE OF e':''}`,
     mode==='self'?[org,siteId,eventId,ctx.membershipId]:[org,siteId,eventId])).rows[0]
    if(!e)throw new ApiFault(404)
    if(!correction){
     const rows=(await sql.query<RequestRow>(`SELECT ${projection} FROM ${join} WHERE r.organization_id=$1 AND r.site_id=$2 AND r.event_id=$3 ORDER BY r.created_at,r.id LIMIT 100`,[org,siteId,eventId])).rows
     return {requests:rows.map(view)}
    }
    if(correction.proposedAt===asIso(e.received_at))throw new ApiFault(400)
    const existing=await sql.query(`SELECT r.id FROM ${join} WHERE r.organization_id=$1 AND r.event_id=$2 AND (d.decision IS NULL OR d.decision='approved') LIMIT 1`,[org,eventId])
    if(existing.rows.length)throw new ApiFault(409)
    const requestId=randomUUID()
    await sql.query(`INSERT INTO operations_core.attendance_correction_request(organization_id,id,event_id,employee_id,site_id,requested_by,proposed_at,reason)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[org,requestId,eventId,e.employee_id,siteId,ctx.subject,correction.proposedAt,correction.reason])
    await audit(sql,org,ctx.subject,requestId,intent.action)
    const saved=(await sql.query<RequestRow>(`SELECT ${projection} FROM ${join} WHERE r.organization_id=$1 AND r.id=$2`,[org,requestId])).rows[0]
    return view(saved)
   })
   return apiSuccess(result,create?201:200)
  }catch(error){if(error&&typeof error==='object'&&'code'in error&&error.code==='23505')return apiError(409);return mapApiError(error)}
 }
}
