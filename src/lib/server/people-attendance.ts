import {randomUUID,createHash} from 'node:crypto'
import {ApiFault,apiError,apiSuccess,authorizedApi,mapApiError,readJsonObject,validId,type ApiDependencies} from './core-api'
import type {SqlExecutor} from './tenant-transaction'
import type {AuthorizedSessionContext} from './session-context'
export const ATTENDANCE_ACTIONS=['in','break_start','break_end','out'] as const
export type MarkAction=typeof ATTENDANCE_ACTIONS[number]
export type MarkState='outside'|'working'|'break'
export function markState(last:MarkAction|null):MarkState{
 return last===null||last==='out'?'outside':last==='break_start'?'break':'working'
}
const next:Record<MarkState,readonly MarkAction[]>={outside:['in'],working:['break_start','out'],break:['break_end']}
export function allowedMark(last:MarkAction|null,candidate:MarkAction):boolean{return next[markState(last)].includes(candidate)}
export type TerminalMark={deviceId:string;employeeId:string;method:'qr'|'code'}
export type AttendanceDependencies=ApiDependencies&{allowedOrigin:string;terminal?:TerminalMark}
export type MarkRow={id:string;employee_id:string;site_id:string;sequence:number;action:MarkAction;source:'session'|'terminal_qr'|'terminal_code'|'terminal_passkey';terminal_id:string|null;claimed_device_at:Date|string|null;received_at:Date|string;synchronized_at:Date|string|null;request_key:string|null;request_digest:string|null}
export function markView(row:MarkRow){
 return {id:row.id,employeeId:row.employee_id,siteId:row.site_id,sequence:row.sequence,action:row.action,source:row.source,terminalId:row.terminal_id,requestKey:row.request_key,
 claimedDeviceAt:row.claimed_device_at?new Date(row.claimed_device_at).toISOString():null,receivedAt:new Date(row.received_at).toISOString(),synchronizedAt:row.synchronized_at?new Date(row.synchronized_at).toISOString():null}
}
function requireOrigin(request:Request,configured:string){
 let origin:string;try{origin=new URL(configured).origin}catch{throw new ApiFault(503)}
 if(!origin.startsWith('https://')||request.headers.get('origin')!==origin||request.headers.get('sec-fetch-site')==='cross-site')throw new ApiFault(403)
}
function deviceInstant(value:unknown):string|null{
 if(value===null)return null
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)||!Number.isFinite(Date.parse(value))||new Date(value).toISOString().slice(0,19)!==value.slice(0,19))throw new ApiFault(400)
 return new Date(value).toISOString()
}
async function audit(sql:SqlExecutor,org:string,actor:string,id:string){
 await sql.query(`INSERT INTO operations_core.audit_event(organization_id,id,actor_subject,action,resource_type,resource_id,outcome,occurred_at,correlation_id)
 VALUES($1,$2,$3,'attendance:self','attendance_event',$4,'allowed',now(),$5)`,[org,randomUUID(),actor,id,randomUUID()])
}
export const MARK_COLUMNS='id,employee_id,site_id,sequence,action,source,terminal_id,claimed_device_at,received_at,synchronized_at,request_key,request_digest'
type AttendanceProvenance=
 | {source:'session';terminalId:null;employeeId:null}
 | {source:'terminal_qr'|'terminal_code'|'terminal_passkey';terminalId:string;employeeId:string}
type AppendInput={siteId:string;action:MarkAction;claimed:string|null;requestKey:string;digest:string;provenance:AttendanceProvenance}
/** Server-internal, transaction-scoped primitive. Caller MUST resolve attendance:self
 * under the same tenant transaction and establish its credential/terminal authority.
 * No pool/session construction, HTTP request or commit here. Passkey source is deliberately
 * unsupported by the current SQL constraint; only disposable integration QA enables it.
 */
export async function appendAttendanceInTransaction(sql:SqlExecutor,ctx:AuthorizedSessionContext,input:AppendInput,clock:()=>Date){
 const {siteId,action,claimed,requestKey,digest,provenance}=input
 if(ctx.action!=='attendance:self'||ctx.siteId!==siteId||ctx.targetSubject!==ctx.subject||
   typeof siteId!=='string'||!validId(siteId)||!ATTENDANCE_ACTIONS.includes(action)||typeof requestKey!=='string'||!validId(requestKey)||requestKey.length<16||typeof digest!=='string'||!/^[a-f0-9]{64}$/.test(digest))throw new ApiFault(400)
 if(!provenance||typeof provenance!=='object')throw new ApiFault(400)
 if(provenance.source==='session'?(provenance.terminalId!==null||provenance.employeeId!==null):
   (!['terminal_qr','terminal_code','terminal_passkey'].includes(provenance.source)||typeof provenance.terminalId!=='string'||!validId(provenance.terminalId)||typeof provenance.employeeId!=='string'||!validId(provenance.employeeId)))throw new ApiFault(400)
 if(claimed!==null&&deviceInstant(claimed)!==claimed)throw new ApiFault(400)
 if(provenance.source==='terminal_passkey'&&claimed!==null)throw new ApiFault(400)
 const org=ctx.organizationId
 const employee=(await sql.query<{id:string}>('SELECT id FROM operations_core.employee WHERE organization_id=$1 AND site_id=$2 AND membership_id=$3 AND active FOR UPDATE',[org,siteId,ctx.membershipId])).rows[0]
 if(!employee||(provenance.employeeId!==null&&provenance.employeeId!==employee.id))throw new ApiFault(404)
 // Replay check precedes state/time validation: original receipt is recoverable
 // even after clock skew or a later valid transition.
 const prior=(await sql.query<MarkRow>(`SELECT ${MARK_COLUMNS} FROM operations_core.attendance_event WHERE organization_id=$1 AND employee_id=$2 AND request_key=$3`,[org,employee.id,requestKey])).rows[0]
 if(prior){
  if(prior.request_digest!==digest||prior.site_id!==siteId||prior.source!==provenance.source||prior.terminal_id!==provenance.terminalId||prior.action!==action)throw new ApiFault(409)
  return {receipt:markView(prior),replay:true}
 }
 const previous=(await sql.query<{sequence:number;action:MarkAction}>('SELECT sequence,action FROM operations_core.attendance_event WHERE organization_id=$1 AND employee_id=$2 ORDER BY sequence DESC LIMIT 1',[org,employee.id])).rows[0]
 if(!allowedMark(previous?.action??null,action))throw new ApiFault(409)
 const now=clock()
 if(claimed&&Math.abs(Date.parse(claimed)-now.getTime())>5*60_000)throw new ApiFault(400)
 const id=randomUUID()
 const result=await sql.query<MarkRow>(`INSERT INTO operations_core.attendance_event(organization_id,id,employee_id,site_id,sequence,action,source,terminal_id,claimed_device_at,received_at,synchronized_at,actor_subject,request_key,request_digest)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,clock_timestamp(),$11,$12,$13) RETURNING ${MARK_COLUMNS}`,
 [org,id,employee.id,siteId,(previous?.sequence??0)+1,action,provenance.source,provenance.terminalId,claimed,now.toISOString(),ctx.subject,requestKey,digest])
 await audit(sql,org,ctx.subject,id)
 return {receipt:markView(result.rows[0]),replay:false}
}
export function createAttendanceHandler(deps:AttendanceDependencies){
 return async(request:Request):Promise<Response>=>{
  if(!['GET','POST'].includes(request.method))return apiError(405)
  try{
   const post=request.method==='POST'
   if(post)requireOrigin(request,deps.allowedOrigin)
   const params=new URL(request.url).searchParams,siteId=params.get('siteId')
   if(params.size!==(post?1:2)||!siteId||!validId(siteId))throw new ApiFault(400)
   const requestKey=post?request.headers.get('idempotency-key'):params.get('requestKey')
   if(!requestKey||!validId(requestKey)||requestKey.length<16)throw new ApiFault(400)
   const session=await deps.sessions.readVerifiedSession(request)
   if(!session)throw new ApiFault(401)
   const fixedDeps={...deps,sessions:{readVerifiedSession:async()=>session}}
   if(!post){
    const receipt=await authorizedApi(request,{action:'attendance:self',siteId,targetSubject:session.subject},fixedDeps,async(sql,ctx)=>{
     const result=await sql.query<MarkRow>(`SELECT ${MARK_COLUMNS} FROM operations_core.attendance_event
     WHERE organization_id=$1 AND site_id=$2 AND request_key=$3 AND employee_id IN
     (SELECT id FROM operations_core.employee WHERE organization_id=$1 AND site_id=$2 AND membership_id=$4 AND active)`,
     [ctx.organizationId,siteId,requestKey,ctx.membershipId])
     if(result.rows.length!==1)throw new ApiFault(404)
     return markView(result.rows[0])
    })
    return apiSuccess(receipt)
   }
   const input=await readJsonObject(request)
   const keys=['action','confirmed','claimedDeviceAt']
   if(Object.keys(input).length!==keys.length||Object.keys(input).some(k=>!keys.includes(k))||input.confirmed!==true||typeof input.action!=='string'||!ATTENDANCE_ACTIONS.includes(input.action as MarkAction))throw new ApiFault(400)
   const action=input.action as MarkAction,claimed=deviceInstant(input.claimedDeviceAt)
   // Stable canonical request hash. Never log the original body or cookie.
   const terminal=deps.terminal
   const source=terminal?terminal.method==='qr'?'terminal_qr':'terminal_code':'session'
   // Preserve BO-12 canonical payload for the existing self-service lane.
   const digest=createHash('sha256').update(JSON.stringify(terminal?[siteId,action,claimed,source,terminal.deviceId,terminal.employeeId]:[siteId,action,claimed])).digest('hex')
   const provenance:AttendanceProvenance=terminal?{source:terminal.method==='qr'?'terminal_qr':'terminal_code',terminalId:terminal.deviceId,employeeId:terminal.employeeId}:{source:'session',terminalId:null,employeeId:null}
   const result=await authorizedApi(request,{action:'attendance:self',siteId,targetSubject:session.subject},fixedDeps,(sql,ctx)=>appendAttendanceInTransaction(sql,ctx,{siteId,action,claimed,requestKey,digest,provenance},deps.now??(()=>new Date())))
   return apiSuccess(result.receipt,result.replay?200:201)
  }catch(error){return mapApiError(error)}
 }
}
