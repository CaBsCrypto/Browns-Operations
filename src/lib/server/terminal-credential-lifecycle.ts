import {randomBytes} from 'node:crypto'

/** Unrouted P0 contract: verified inputs are constructed by trusted server authorities only. */
export type EmployeeScope=Readonly<{organizationId:string;siteId:string;employeeId:string}>
export type VerifiedHr=Readonly<{organizationId:string;siteId:string;actorId:string;canManageCredentials:boolean;active:boolean;expiresAt:number}>
export type VerifiedEmployee=EmployeeScope&Readonly<{identityRef:string;sessionId:string;assurance:'enrollment'|'supervised_recovery';active:boolean;expiresAt:number}>
type Mode='initial'|'recovery'
type Credential=Readonly<{credentialId:string;publicKeyRef:string;status:'active'|'revoked'}>
type Grant=Readonly<{challenge:string;mode:Mode;actorId:string;identityRef:string;employeeSessionId:string;origin:string;rpId:string;expiresAt:number}>
export type Lifecycle=Readonly<{scope:EmployeeScope;version:number;credentials:readonly Credential[];grant:Grant|null}>
type Audit=Readonly<{event:'enrollment_issued'|'credential_enrolled'|'credential_revoked';scope:EmployeeScope;actorId:string;mode?:Mode;reason?:'lost_device'|'administrative_revocation';at:number;version:number}>
export type RegistrationProof=Readonly<{challenge:string;credentialId:string;publicKeyRef:string;origin:string;rpId:string;type:'webauthn.create';userPresent:true;userVerified:true;crossOrigin:false}>
export interface RegistrationVerifier<A>{
 /** Must be a reviewed implementation validating registration and key provenance; not client flags. */
 verify(assertion:A,expected:Readonly<{challenge:string;scope:EmployeeScope;origin:string;rpId:string}>):Promise<RegistrationProof|null>
}
const REF=/^[A-Za-z0-9_.:-]{1,256}$/
const TTL=60_000
function demand(ok:unknown):asserts ok{if(!ok)throw new Error('Credential lifecycle rejected')}
function ref(value:unknown){return typeof value==='string'&&REF.test(value)}
function live(expiry:number,now:number){return Number.isSafeInteger(now)&&Number.isSafeInteger(expiry)&&expiry>now}
function same(a:EmployeeScope,b:EmployeeScope){return a.organizationId===b.organizationId&&a.siteId===b.siteId&&a.employeeId===b.employeeId}
function authorize(state:Lifecycle,hr:VerifiedHr,now:number){
 demand(hr.active===true&&hr.canManageCredentials===true&&live(hr.expiresAt,now)&&ref(hr.actorId))
 demand(hr.organizationId===state.scope.organizationId&&hr.siteId===state.scope.siteId)
}
function employee(state:Lifecycle,identity:VerifiedEmployee,now:number){
 demand(identity.active===true&&live(identity.expiresAt,now)&&same(state.scope,identity)&&ref(identity.identityRef)&&ref(identity.sessionId))
}
function config(origin:string,rpId:string){
 const url=new URL(origin);demand(url.protocol==='https:'&&url.origin===origin&&url.hostname===rpId)
}
function next(state:Lifecycle,credentials:readonly Credential[],grant:Grant|null):Lifecycle{
 return Object.freeze({...state,version:state.version+1,credentials:Object.freeze([...credentials]),grant})
}
export function newLifecycle(scope:EmployeeScope):Lifecycle{
 demand([scope.organizationId,scope.siteId,scope.employeeId].every(ref))
 return Object.freeze({scope:Object.freeze({...scope}),version:0,credentials:Object.freeze([]),grant:null})
}
export function issueEnrollment(input:{state:Lifecycle;hr:VerifiedHr;identity:VerifiedEmployee;mode:Mode;confirmed:boolean;origin:string;rpId:string;now:number}){
 const {state,hr,identity,mode,confirmed,origin,rpId,now}=input
 authorize(state,hr,now);employee(state,identity,now);config(origin,rpId)
 demand(confirmed===true&&!state.credentials.some(c=>c.status==='active'))
 demand(identity.assurance===(mode==='initial'?'enrollment':'supervised_recovery'))
 demand(mode==='initial'?state.credentials.length===0:mode==='recovery'&&state.credentials.length>0&&state.credentials.every(c=>c.status==='revoked'))
 // Do not replace a live enrollment grant; reissue only after expiry.
 demand(state.grant===null||!live(state.grant.expiresAt,now))
 const grant:Grant=Object.freeze({challenge:randomBytes(32).toString('base64url'),mode,actorId:hr.actorId,identityRef:identity.identityRef,employeeSessionId:identity.sessionId,origin,rpId,expiresAt:Math.min(hr.expiresAt,identity.expiresAt,now+TTL)})
 const updated=next(state,state.credentials,grant)
 const audit:Audit=Object.freeze({event:'enrollment_issued',scope:state.scope,actorId:hr.actorId,mode,at:now,version:updated.version})
 return{updated,challenge:grant.challenge,commitDeadline:grant.expiresAt,audit}
}
/** Credential persistence + audit must be atomic, under aggregate and unique credential ID locks. */
export async function completeEnrollment<A>(input:{state:Lifecycle;hr:VerifiedHr;identity:VerifiedEmployee;confirmed:boolean;assertion:A;verifier:RegistrationVerifier<A>;now:()=>number}){
 const {state,hr,identity,confirmed,assertion,verifier,now}=input
 const grant=state.grant
 function check(time:number){
  authorize(state,hr,time);employee(state,identity,time)
  demand(grant!==null&&live(grant.expiresAt,time)&&confirmed===true&&grant.actorId===hr.actorId&&grant.identityRef===identity.identityRef&&grant.employeeSessionId===identity.sessionId&&identity.assurance===(grant.mode==='initial'?'enrollment':'supervised_recovery'))
  demand(!state.credentials.some(c=>c.status==='active'))
 }
 check(now());demand(grant!==null)
 const proof=await verifier.verify(assertion,{challenge:grant.challenge,scope:state.scope,origin:grant.origin,rpId:grant.rpId})
 demand(proof!==null&&proof.challenge===grant.challenge&&proof.origin===grant.origin&&proof.rpId===grant.rpId&&proof.type==='webauthn.create'&&proof.userPresent===true&&proof.userVerified===true&&proof.crossOrigin===false&&ref(proof.credentialId)&&ref(proof.publicKeyRef))
 demand(!state.credentials.some(c=>c.credentialId===proof.credentialId||c.publicKeyRef===proof.publicKeyRef))
 const at=now();check(at)
 const credential:Credential=Object.freeze({credentialId:proof.credentialId,publicKeyRef:proof.publicKeyRef,status:'active'})
 const updated=next(state,[...state.credentials,credential],null)
 const audit:Audit=Object.freeze({event:'credential_enrolled',scope:state.scope,actorId:hr.actorId,mode:grant.mode,at,version:updated.version})
 return{updated,audit,commitDeadline:Math.min(grant.expiresAt,hr.expiresAt,identity.expiresAt)}
}
export function revokeCredential(input:{state:Lifecycle;hr:VerifiedHr;credentialId:string;reason:'lost_device'|'administrative_revocation';confirmed:boolean;now:number}){
 const {state,hr,credentialId,reason,confirmed,now}=input
 authorize(state,hr,now)
 demand(confirmed===true&&(reason==='lost_device'||reason==='administrative_revocation'))
 demand(state.credentials.some(c=>c.credentialId===credentialId&&c.status==='active'))
 const updated=next(state,state.credentials.map(c=>c.credentialId===credentialId?Object.freeze({...c,status:'revoked' as const}):c),null)
 const audit:Audit=Object.freeze({event:'credential_revoked',scope:state.scope,actorId:hr.actorId,reason,at:now,version:updated.version})
 return{updated,audit,commitDeadline:hr.expiresAt}
}
/** Read only current locked authoritative state. Not an authentication result. */
export function isActiveCredential(state:Lifecycle,scope:EmployeeScope,credentialId:string):boolean{
 return same(state.scope,scope)&&state.credentials.filter(c=>c.status==='active').length===1&&state.credentials.some(c=>c.credentialId===credentialId&&c.status==='active')
}
