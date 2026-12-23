import {ApiFault,apiError,mapApiError,readJsonObject,validId,type ApiDependencies} from './core-api'
import {createAttendanceHandler,ATTENDANCE_ACTIONS,type MarkAction} from './people-attendance'
import type {VerifiedSession} from './session-context'

export type TerminalIdentity={deviceId:string;organizationId:string;siteId:string;expiresAt:string;active:boolean}
export interface TerminalAuthority{
 // Validates a separately issued device credential and revocation, never a
 // device ID from JSON or headers alone.
 readVerifiedTerminal(request:Request):Promise<TerminalIdentity|null>
}
export type VerifiedAlternative={
 subject:string;employeeId:string;organizationId:string;siteId:string;deviceId:string
 method:'qr'|'code';expiresAt:string;revoked:boolean
}
export interface AlternativeVerifier{
 // Real implementation must verify the actual credential, enforce attempt
 // limits, expiry, revocation, and QR replay protection. No raw data/logging.
 verify(input:{terminal:TerminalIdentity;method:'qr'|'code';credential:string;selectedEmployeeId:string|null;idempotencyKey:string}):Promise<VerifiedAlternative|null>
}
export type TerminalDeps=Pick<ApiDependencies,'pool'|'now'>&{terminalAuthority:TerminalAuthority;verifier:AlternativeVerifier;allowedOrigin:string}
function origin(request:Request,configured:string){
 let o:string;try{o=new URL(configured).origin}catch{throw new ApiFault(503)}
 if(!o.startsWith('https://')||request.headers.get('origin')!==o||request.headers.get('sec-fetch-site')==='cross-site')throw new ApiFault(403)
}
export function createTerminalAttendanceHandler(deps:TerminalDeps){
 return async(request:Request):Promise<Response>=>{
  if(request.method!=='POST')return apiError(405)
  try{
   origin(request,deps.allowedOrigin)
   const key=request.headers.get('idempotency-key')
   if(!key||!validId(key)||key.length<16)throw new ApiFault(400)
   if(new URL(request.url).search)throw new ApiFault(400)
   const input=await readJsonObject(request)
   const keys=['method','credential','selectedEmployeeId','action','confirmed','claimedDeviceAt']
   if(Object.keys(input).length!==keys.length||Object.keys(input).some(k=>!keys.includes(k)))throw new ApiFault(400)
   const {method,credential,selectedEmployeeId,action,confirmed,claimedDeviceAt}=input
   if((method!=='qr'&&method!=='code')||typeof credential!=='string'||!credential.trim()||credential.length>512||
    (selectedEmployeeId!==null&&(typeof selectedEmployeeId!=='string'||!validId(selectedEmployeeId)))||
    (method==='code'&&!selectedEmployeeId)||confirmed!==true||typeof action!=='string'||!ATTENDANCE_ACTIONS.includes(action as MarkAction))throw new ApiFault(400)
   const clock=deps.now??(()=>new Date())
   const terminal=await deps.terminalAuthority.readVerifiedTerminal(request)
   const terminalExpiry=terminal?Date.parse(terminal.expiresAt):NaN
   if(!terminal||terminal.active!==true||typeof terminal.deviceId!=='string'||!validId(terminal.deviceId)||typeof terminal.organizationId!=='string'||!validId(terminal.organizationId)||typeof terminal.siteId!=='string'||!validId(terminal.siteId)||!Number.isFinite(terminalExpiry)||terminalExpiry<=clock().getTime())throw new ApiFault(401)
   const proof=await deps.verifier.verify({terminal,method,credential,selectedEmployeeId:selectedEmployeeId as string|null,idempotencyKey:key})
   const proofExpiry=proof?Date.parse(proof.expiresAt):NaN,now=clock().getTime()
   if(!proof||proof.revoked!==false||proof.method!==method||proof.organizationId!==terminal.organizationId||proof.siteId!==terminal.siteId||
     proof.deviceId!==terminal.deviceId||typeof proof.employeeId!=='string'||!validId(proof.employeeId)||typeof proof.subject!=='string'||!proof.subject.trim()||
     (selectedEmployeeId!==null&&selectedEmployeeId!==proof.employeeId)||!Number.isFinite(proofExpiry)||!Number.isFinite(now)||proofExpiry<=now||terminalExpiry<=now)throw new ApiFault(401)
   const session:VerifiedSession={subject:proof.subject,activeOrganizationId:proof.organizationId,expiresAt:new Date(Math.min(terminalExpiry,proofExpiry)).toISOString(),revoked:false}
   // The verified authority, not the submitted profile, supplies subject/site.
   // Discard credential before invoking the shared mark engine.
   const internal=new Request(new URL('/internal/attendance?siteId='+encodeURIComponent(terminal.siteId),request.url),{
    method:'POST',headers:{origin:request.headers.get('origin')!,'content-type':'application/json','idempotency-key':key},
    body:JSON.stringify({action,confirmed:true,claimedDeviceAt}),
   })
   return createAttendanceHandler({pool:deps.pool,now:clock,sessions:{readVerifiedSession:async()=>session},allowedOrigin:deps.allowedOrigin,
    terminal:{deviceId:proof.deviceId,employeeId:proof.employeeId,method}})(internal)
  }catch(error){return mapApiError(error)}
 }
}
