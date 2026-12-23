// Experimental 1:1 verification CONTRACT only. No engine, biometric model,
// image handling, template storage or 1:N recognition implemented here.
import {ALTERNATIVES,currentConsent,type ConsentRow} from './verification-consent'
import type {TerminalIdentity} from './terminal-attendance'
import {validId} from './core-api'
export type SelectedIdentity={
 organizationId:string;siteId:string;employeeId:string;subject:string;active:boolean;consent:ConsentRow|null
}
export interface VerificationDirectory{
 // Trusted backend lookup for exactly the selected employee in a verified
 // terminal scope, returns current membership/consent, never a gallery.
 loadSelected(terminal:TerminalIdentity,employeeId:string):Promise<SelectedIdentity|null>
}
export type OneToOneProof={
 organizationId:string;siteId:string;deviceId:string;employeeId:string;subject:string;challengeId:string;
 matched:boolean;liveness:'passed'|'failed'|'unavailable';expiresAt:string
}
export interface OneToOneEngine{
 // Provider must validate challenge freshness, match only declared subject,
 // presentation-attack controls, model provenance and attempt limits. Input
 // is an opaque challenge reference, no pixel/vector payload.
 verifySelected(input:{terminal:TerminalIdentity;subject:string;employeeId:string;challengeId:string}):Promise<OneToOneProof|null>
}
export type VerificationResult={ok:false;reason:'unavailable'|'consent_required'|'not_verified';alternatives:typeof ALTERNATIVES}|
 {ok:true;proof:{employeeId:string;subject:string;organizationId:string;siteId:string;deviceId:string;challengeId:string;expiresAt:string};alternatives:typeof ALTERNATIVES}
const deny=(reason:'unavailable'|'consent_required'|'not_verified'):VerificationResult=>({ok:false,reason,alternatives:ALTERNATIVES})
export async function verifyDeclaredIdentity(deps:{directory:VerificationDirectory;engine:OneToOneEngine;now?:()=>Date},
 terminal:TerminalIdentity,selectedEmployeeId:string,challengeId:string):Promise<VerificationResult>{
 try{
  const clock=deps.now??(()=>new Date())
  const tExpiry=Date.parse(terminal.expiresAt)
  if(terminal.active!==true||!validId(terminal.deviceId)||!validId(terminal.organizationId)||!validId(terminal.siteId)||!validId(selectedEmployeeId)||!validId(challengeId)||
     !Number.isFinite(tExpiry)||!Number.isFinite(clock().getTime())||tExpiry<=clock().getTime())return deny('not_verified')
  const selected=await deps.directory.loadSelected(terminal,selectedEmployeeId)
  const scoped=(x:SelectedIdentity|null):x is SelectedIdentity=>!!x&&x.active===true&&x.employeeId===selectedEmployeeId&&x.organizationId===terminal.organizationId&&x.siteId===terminal.siteId&&typeof x.subject==='string'&&!!x.subject.trim()
  if(!scoped(selected))return deny('not_verified')
  if(currentConsent(selected.consent,clock())!=='granted')return deny('consent_required')
  const proof=await deps.engine.verifySelected({terminal,employeeId:selected.employeeId,subject:selected.subject,challengeId})
  const now=clock(),expiry=proof?Date.parse(proof.expiresAt):NaN
  if(!proof||proof.matched!==true||proof.liveness!=='passed'||proof.organizationId!==terminal.organizationId||proof.siteId!==terminal.siteId||proof.deviceId!==terminal.deviceId||
   proof.employeeId!==selected.employeeId||proof.subject!==selected.subject||proof.challengeId!==challengeId||!Number.isFinite(expiry)||expiry<=now.getTime()||tExpiry<=now.getTime())return deny('not_verified')
  // Refresh consent and identity after the external check. Any withdrawal
  // or changed consent generation invalidates the attempted verification.
  const fresh=await deps.directory.loadSelected(terminal,selectedEmployeeId)
  if(!scoped(fresh)||fresh.subject!==selected.subject)return deny('not_verified')
  if(currentConsent(fresh.consent,clock())!=='granted'||fresh.consent?.id!==selected.consent?.id)return deny('consent_required')
  const until=Math.min(expiry,tExpiry,Date.parse(String(fresh.consent!.expires_at)),clock().getTime()+30_000)
  if(!Number.isFinite(until)||until<=clock().getTime())return deny('not_verified')
  // An ephemeral result is not a signed credential or mark. A later
  // confirmation endpoint must revalidate consent and consume provider proof.
  return {ok:true,proof:{employeeId:proof.employeeId,subject:proof.subject,organizationId:proof.organizationId,siteId:proof.siteId,deviceId:proof.deviceId,challengeId:proof.challengeId,expiresAt:new Date(until).toISOString()},alternatives:ALTERNATIVES}
 }catch{return deny('unavailable')}
}
