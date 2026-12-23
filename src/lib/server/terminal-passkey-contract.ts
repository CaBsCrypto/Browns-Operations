import {createHash,randomBytes,timingSafeEqual} from 'node:crypto'
import type {MarkAction} from './people-attendance'

/**
 * P0 server-only design contract. No HTTP route or usable WebAuthn verifier.
 * Inputs labelled Verified must be constructed ONLY by trusted server authorities.
 * Persist transitions with row locks in the same transaction as the attendance mark.
 */
export type VerifiedTerminal={organizationId:string;siteId:string;terminalId:string;active:boolean;expiresAt:number}
export type VerifiedPhone={organizationId:string;siteId:string;employeeId:string;sessionId:string;active:boolean;expiresAt:number}
export type VerifiedCredential={organizationId:string;employeeId:string;credentialId:string;active:boolean}
export type Scope=Readonly<{organizationId:string;siteId:string;terminalId:string;employeeId:string;sessionId:string;credentialId:string;action:MarkAction;requestKey:string}>
type Rendezvous=Readonly<{tokenDigest:string;organizationId:string;siteId:string;terminalId:string;expiresAt:number;state:'open'|'claimed'}>
type Challenge=Readonly<{id:string;challenge:string;scope:Scope;origin:string;rpId:string;expiresAt:number;state:'pending'|'consumed'}>
export type VerifiedAssertion=Readonly<{challenge:string;credentialId:string;origin:string;rpId:string;type:'webauthn.get';userPresent:true;userVerified:true;crossOrigin:false}>
/** A future implementation must use reviewed WebAuthn verification; never pass client-provided flags. */
export interface AssertionVerifier<A>{
 verify(assertion:A,expected:Readonly<{challenge:string;scope:Scope;origin:string;rpId:string}>):Promise<VerifiedAssertion|null>
}
const ACTIONS:readonly MarkAction[]=['in','out','break_start','break_end']
const TOKEN=/^[A-Za-z0-9_-]{43}$/
const FIELD=/^[A-Za-z0-9_.:-]{1,256}$/
const REQUEST_KEY=/^[A-Za-z0-9_.:-]{16,128}$/
const QR_TTL=45_000,CHALLENGE_TTL=60_000
function demand(ok:unknown):asserts ok{if(!ok)throw new Error('Terminal credential contract rejected')}
function alive(expiresAt:number,now:number){return Number.isSafeInteger(now)&&Number.isSafeInteger(expiresAt)&&expiresAt>now}
function field(x:unknown){return typeof x==='string'&&FIELD.test(x)}
function validScope(scope:Scope){return [scope.organizationId,scope.siteId,scope.terminalId,scope.employeeId,scope.sessionId,scope.credentialId].every(field)&&typeof scope.requestKey==='string'&&REQUEST_KEY.test(scope.requestKey)&&ACTIONS.includes(scope.action)}
function sameScope(a:Scope,b:Scope){return a.organizationId===b.organizationId&&a.siteId===b.siteId&&a.terminalId===b.terminalId&&a.employeeId===b.employeeId&&a.sessionId===b.sessionId&&a.credentialId===b.credentialId&&a.action===b.action&&a.requestKey===b.requestKey}
function digest(token:string){return createHash('sha256').update(token).digest('hex')}
function tokenMatches(token:string,expected:string){return TOKEN.test(token)&&/^[a-f0-9]{64}$/.test(expected)&&timingSafeEqual(Buffer.from(digest(token),'hex'),Buffer.from(expected,'hex'))}
function random(){return randomBytes(32).toString('base64url')}
function config(origin:string,rpId:string){
 const url=new URL(origin)
 // Deliberately require one configured exact HTTPS RP hostname. No origin wildcard.
 demand(url.protocol==='https:'&&url.origin===origin&&url.hostname===rpId)
}
function scopeFor(terminal:VerifiedTerminal,phone:VerifiedPhone,credential:VerifiedCredential,action:MarkAction,requestKey:string,now:number):Scope{
 demand(terminal.active===true&&phone.active===true&&credential.active===true&&alive(terminal.expiresAt,now)&&alive(phone.expiresAt,now))
 demand(terminal.organizationId===phone.organizationId&&terminal.siteId===phone.siteId&&credential.organizationId===phone.organizationId&&credential.employeeId===phone.employeeId)
 const scope={organizationId:terminal.organizationId,siteId:terminal.siteId,terminalId:terminal.terminalId,employeeId:phone.employeeId,sessionId:phone.sessionId,credentialId:credential.credentialId,action,requestKey}
 demand(validScope(scope))
 return Object.freeze(scope)
}
export function issueRendezvous(terminal:VerifiedTerminal,now:number){
 demand(terminal.active===true&&alive(terminal.expiresAt,now)&&[terminal.organizationId,terminal.siteId,terminal.terminalId].every(field))
 const token=random()
 const record:Rendezvous=Object.freeze({tokenDigest:digest(token),organizationId:terminal.organizationId,siteId:terminal.siteId,terminalId:terminal.terminalId,expiresAt:Math.min(terminal.expiresAt,now+QR_TTL),state:'open'})
 return{token,record}
}
/** Atomic persistence must compare-and-transition the stored open row. */
export function claimAndIssueChallenge(input:{record:Rendezvous;token:string;terminal:VerifiedTerminal;phone:VerifiedPhone;credential:VerifiedCredential;action:MarkAction;requestKey:string;confirmed:boolean;origin:string;rpId:string;now:number}){
 const {record,token,terminal,phone,credential,action,requestKey,confirmed,origin,rpId,now}=input
 demand(confirmed===true&&record.state==='open'&&alive(record.expiresAt,now)&&tokenMatches(token,record.tokenDigest))
 demand(record.organizationId===terminal.organizationId&&record.siteId===terminal.siteId&&record.terminalId===terminal.terminalId)
 config(origin,rpId)
 const scope=scopeFor(terminal,phone,credential,action,requestKey,now)
 const challenge:Challenge=Object.freeze({id:random(),challenge:random(),scope,origin,rpId,expiresAt:Math.min(terminal.expiresAt,phone.expiresAt,now+CHALLENGE_TTL),state:'pending'})
 const claimed:Rendezvous=Object.freeze({...record,state:'claimed'})
 return{claimed,challenge}
}
/**
 * Must run under challenge/credential/employee locks; caller persists consumed
 * state with the mark/audit and checks the deadline again immediately before commit.
 * This transition by itself does not provide cross-process replay prevention.
 */
export async function verifyAndConsumeChallenge<A>(input:{record:Challenge;terminal:VerifiedTerminal;phone:VerifiedPhone;credential:VerifiedCredential;action:MarkAction;requestKey:string;confirmed:boolean;assertion:A;verifier:AssertionVerifier<A>;now:()=>number}){
 const {record,terminal,phone,credential,action,requestKey,confirmed,assertion,verifier,now}=input
 demand(confirmed===true&&record.state==='pending'&&alive(record.expiresAt,now()))
 const scope=scopeFor(terminal,phone,credential,action,requestKey,now())
 demand(sameScope(record.scope,scope))
 config(record.origin,record.rpId)
 const proof=await verifier.verify(assertion,{challenge:record.challenge,scope,origin:record.origin,rpId:record.rpId})
 demand(proof!==null&&proof.challenge===record.challenge&&proof.credentialId===scope.credentialId&&proof.origin===record.origin&&proof.rpId===record.rpId&&proof.type==='webauthn.get'&&proof.userPresent===true&&proof.userVerified===true&&proof.crossOrigin===false)
 demand(alive(record.expiresAt,now())&&sameScope(scopeFor(terminal,phone,credential,action,requestKey,now()),record.scope))
 const consumed:Challenge=Object.freeze({...record,state:'consumed'})
 return{consumed,scope,commitDeadline:Math.min(record.expiresAt,terminal.expiresAt,phone.expiresAt)}
}
