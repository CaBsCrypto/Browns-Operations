import {createHash} from 'node:crypto'
import {verifyRegistrationResponse,verifyAuthenticationResponse,type AuthenticationResponseJSON,type RegistrationResponseJSON,type WebAuthnCredential,type CredentialDeviceType} from '@simplewebauthn/server'
import {COSEALG,decodeAttestationObject,decodeClientDataJSON} from '@simplewebauthn/server/helpers'
import type {EmployeeScope,RegistrationProof} from './terminal-credential-lifecycle'
import type {Scope,VerifiedAssertion} from './terminal-passkey-contract'

/** Unrouted adapter. Expected scope and stored keys MUST come from locked, authorized server records. */
type Expected={challenge:string;scope:EmployeeScope;origin:string;rpId:string}
export type CandidateCredential=Readonly<{
 scope:EmployeeScope;origin:string;rpId:string;userHandle:string;credential:WebAuthnCredential;publicKeyRef:string
 deviceType:CredentialDeviceType;backedUp:boolean
}>
export type EnrollmentCandidate=CandidateCredential&Readonly<{registrationChallenge:string;registrationOrigin:string;registrationRpId:string}>
export type StoredCredential=CandidateCredential&Readonly<{active:boolean}>
const MAX=16_384
function base64url(value:unknown,max=MAX):value is string{
 return typeof value==='string'&&value.length>0&&value.length<=max&&/^[A-Za-z0-9_-]+$/.test(value)&&Buffer.from(value,'base64url').toString('base64url')===value
}
function validExpected(e:Expected){
 const origin=new URL(e.origin)
 return origin.protocol==='https:'&&origin.origin===e.origin&&origin.hostname===e.rpId&&base64url(e.challenge,128)&&[e.scope.organizationId,e.scope.siteId,e.scope.employeeId].every(s=>typeof s==='string'&&s.length>0)
}
function exactClientData(encoded:string,e:Expected,type:'webauthn.create'|'webauthn.get'){
 if(!base64url(encoded))return false
 const data=decodeClientDataJSON(encoded)
 // Require explicit false: the pinned library permits crossOrigin=true when
 // topOrigin is absent (Safari compatibility). This pilot intentionally does not.
 return data.type===type&&data.origin===e.origin&&data.challenge===e.challenge&&data.crossOrigin===false&&data.topOrigin===undefined
}
function sameOwner(a:EmployeeScope,b:EmployeeScope){
 return a.organizationId===b.organizationId&&a.siteId===b.siteId&&a.employeeId===b.employeeId
}
function validCounter(value:number){return Number.isSafeInteger(value)&&value>=0&&value<=0xffffffff}
function keyRef(key:Uint8Array){return createHash('sha256').update(key).digest('hex')}
/**
 * Registration with attestation:none supplies a candidate key, NOT proof of
 * hardware provenance or possession. Before activation require a separate,
 * fresh authentication ceremony with this candidate under a locked enrollment grant.
 */
export async function verifyEnrollmentCandidate(response:RegistrationResponseJSON,expected:Expected&{userHandle:string}):Promise<{candidate:EnrollmentCandidate}|null>{
 try{
  if(!validExpected(expected)||!base64url(expected.userHandle,86)||!base64url(response.id,256)||response.rawId!==response.id||
   !exactClientData(response.response.clientDataJSON,expected,'webauthn.create')||!base64url(response.response.attestationObject))return null
  // Privacy-first pilot: only none, avoiding metadata/attestation trust services.
  if(decodeAttestationObject(Buffer.from(response.response.attestationObject,'base64url')).get('fmt')!=='none')return null
  const result=await verifyRegistrationResponse({response,expectedChallenge:expected.challenge,expectedOrigin:expected.origin,expectedRPID:expected.rpId,
   expectedType:'webauthn.create',requireUserPresence:true,requireUserVerification:true,supportedAlgorithmIDs:[COSEALG.ES256]})
  if(!result.verified)return null
  const info=result.registrationInfo
  if(info.fmt!=='none'||info.credential.id!==response.id||info.origin!==expected.origin||info.rpID!==expected.rpId||
   info.userVerified!==true||!validCounter(info.credential.counter))return null
  const candidate:EnrollmentCandidate={registrationChallenge:expected.challenge,registrationOrigin:expected.origin,registrationRpId:expected.rpId,scope:{...expected.scope},origin:expected.origin,rpId:expected.rpId,userHandle:expected.userHandle,
   credential:{id:info.credential.id,publicKey:Uint8Array.from(info.credential.publicKey),counter:info.credential.counter},
   publicKeyRef:keyRef(info.credential.publicKey),deviceType:info.credentialDeviceType,backedUp:info.credentialBackedUp}
  return{candidate}
 }catch{return null}
}
/** Authentication proof for account-bound flow. Persist counter+backup state atomically with consumption. */
async function verifyAssertion(response:AuthenticationResponseJSON,expected:Expected&{scope:EmployeeScope&{credentialId:string}},stored:CandidateCredential):Promise<{proof:VerifiedAssertion;newCounter:number;backedUp:boolean}|null>{
 try{
  if(!validExpected(expected)||!sameOwner(stored.scope,expected.scope)||stored.origin!==expected.origin||stored.rpId!==expected.rpId||
   expected.scope.credentialId!==stored.credential.id||!base64url(response.id,256)||response.id!==stored.credential.id||response.rawId!==response.id||
   !base64url(stored.userHandle,86)||!validCounter(stored.credential.counter)||stored.publicKeyRef!==keyRef(stored.credential.publicKey)||
   !exactClientData(response.response.clientDataJSON,expected,'webauthn.get')||!base64url(response.response.authenticatorData)||
   !base64url(response.response.signature))return null
  // This is never discoverable/usernameless lookup; if authenticator includes a
  // handle, it must match the independently authenticated account exactly.
  const userHandle=response.response.userHandle
  if(userHandle!==undefined&&(!base64url(userHandle,86)||userHandle!==stored.userHandle))return null
  const result=await verifyAuthenticationResponse({response,expectedChallenge:expected.challenge,expectedOrigin:expected.origin,
   expectedRPID:expected.rpId,expectedType:'webauthn.get',credential:stored.credential,requireUserVerification:true})
  const info=result.authenticationInfo
  if(!result.verified||info.credentialID!==stored.credential.id||info.origin!==expected.origin||info.rpID!==expected.rpId||
   info.userVerified!==true||info.credentialDeviceType!==stored.deviceType||!validCounter(info.newCounter))return null
  return{proof:{challenge:expected.challenge,credentialId:stored.credential.id,origin:expected.origin,rpId:expected.rpId,
   type:'webauthn.get',userPresent:true,userVerified:true,crossOrigin:false},newCounter:info.newCounter,backedUp:info.credentialBackedUp}
 }catch{return null}
}

/** Separate fresh challenge establishes possession before enrollment can be activated.
 * The pending candidate and independent challenge must be loaded from the same locked
 * enrollment grant and checked for expiry and scope by the future transaction caller.
 */
export async function verifyEnrollmentPossession(response:AuthenticationResponseJSON,expected:Expected&{scope:EmployeeScope&{credentialId:string}},candidate:EnrollmentCandidate):Promise<{proof:RegistrationProof;candidate:CandidateCredential}|null>{
 if(expected.challenge===candidate.registrationChallenge||expected.origin!==candidate.registrationOrigin||expected.rpId!==candidate.registrationRpId)return null
 const result=await verifyAssertion(response,expected,candidate)
 if(!result)return null
 const {registrationChallenge,registrationOrigin,registrationRpId,...rest}=candidate
 return{proof:{challenge:registrationChallenge,credentialId:candidate.credential.id,publicKeyRef:candidate.publicKeyRef,origin:expected.origin,rpId:expected.rpId,
  type:'webauthn.create',userPresent:true,userVerified:true,crossOrigin:false},
  candidate:{...rest,credential:{...rest.credential,counter:result.newCounter},backedUp:result.backedUp}}
}
/** Only an independently authenticated account and current active registry record can reach this path. */
export async function verifyTerminalAuthentication(response:AuthenticationResponseJSON,expected:Expected&{scope:Scope},stored:StoredCredential){
 if(stored.active!==true)return null
 return verifyAssertion(response,expected,stored)
}
