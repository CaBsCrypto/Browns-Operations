// @vitest-environment node
import {describe,expect,it} from 'vitest'
import {createPrivateKey,createPublicKey,sign,verify} from 'node:crypto'
import {issueRendezvous,claimAndIssueChallenge,verifyAndConsumeChallenge,type AssertionVerifier,type VerifiedAssertion} from '../../lib/server/terminal-passkey-contract'

const NOW=1_700_000_000_000
const terminal={organizationId:'org-fixture',siteId:'site-fixture',terminalId:'terminal-fixture',active:true,expiresAt:NOW+120_000}
const phone={organizationId:terminal.organizationId,siteId:terminal.siteId,employeeId:'employee-fixture',sessionId:'phone-session-fixture',active:true,expiresAt:NOW+120_000}
const credential={organizationId:phone.organizationId,employeeId:phone.employeeId,credentialId:'credential-fixture',active:true}
const origin='https://attendance.example.invalid',rpId='attendance.example.invalid'
const intent={terminal,phone,credential,action:'in' as const,requestKey:'request-fixture-0001',confirmed:true}
const timing={origin,rpId,now:NOW}
type SyntheticPayload=Omit<VerifiedAssertion,'userPresent'|'userVerified'|'crossOrigin'|'type'>&{userPresent:boolean;userVerified:boolean;crossOrigin:boolean;type:string}
type SyntheticAssertion={payload:SyntheticPayload;signature:Buffer}
// Known deterministic TEST KEY, intentionally not a WebAuthn credential.
// RFC 8410 Ed25519 PKCS#8 seed wrapper; never used in the application.
const privateKey=createPrivateKey({key:Buffer.from('302e020100300506032b657004220420'+'11'.repeat(32),'hex'),format:'der',type:'pkcs8'})
const publicKey=createPublicKey(privateKey)
function synthetic(payload:SyntheticPayload):SyntheticAssertion{
 return{payload,signature:sign(null,Buffer.from(JSON.stringify(payload)),privateKey)}
}
const verifier:AssertionVerifier<SyntheticAssertion>={async verify(assertion){
 const {payload,signature}=assertion
 if(!verify(null,Buffer.from(JSON.stringify(payload)),publicKey,signature))return null
 // These checks are part of a signed synthetic fixture, not a WebAuthn decoder.
 if(payload.userPresent!==true||payload.userVerified!==true||payload.crossOrigin!==false||payload.type!=='webauthn.get')return null
 return payload as VerifiedAssertion
}}
function setup(){
 const {record,token}=issueRendezvous(terminal,NOW)
 const claimInput={record,token,...intent,...timing}
 const {claimed,challenge}=claimAndIssueChallenge(claimInput)
 const payload={challenge:challenge.challenge,credentialId:credential.credentialId,origin,rpId,type:'webauthn.get',userPresent:true,userVerified:true,crossOrigin:false}
 const assertion=synthetic(payload)
 const consumeInput={record:challenge,...intent,assertion,verifier,now:()=>NOW+1}
 return{record,token,claimInput,claimed,challenge,payload,consumeInput}
}

describe('unrouted terminal personal credential P0 contract',()=>{
 it('issues distinct opaque secrets, retains only token digest, and binds all challenge scope',()=>{
  const a=setup(),b=setup()
  expect(a.token).not.toBe(b.token)
  expect(a.challenge.challenge).not.toBe(a.token)
  expect(a.challenge.challenge).not.toBe(b.challenge.challenge)
  expect(JSON.stringify(a.record)).not.toContain(a.token)
  expect(a.record.expiresAt).toBe(NOW+45_000)
  expect(a.challenge.expiresAt).toBe(NOW+60_000)
  expect(a.claimed.state).toBe('claimed')
  expect(a.challenge.scope).toEqual({organizationId:terminal.organizationId,siteId:terminal.siteId,terminalId:terminal.terminalId,employeeId:phone.employeeId,sessionId:phone.sessionId,credentialId:credential.credentialId,action:intent.action,requestKey:intent.requestKey})
 })
 it('validates a synthetic signature in scope, returns consumed state, rejects its replay',async()=>{
  const a=setup()
  const result=await verifyAndConsumeChallenge(a.consumeInput)
  expect(result).toEqual({consumed:{...a.challenge,state:'consumed'},scope:a.challenge.scope,commitDeadline:NOW+60_000})
  await expect(verifyAndConsumeChallenge({...a.consumeInput,record:result.consumed})).rejects.toThrow()
 })
 it('rejects repeat claim and absent confirmation',()=>{
  const a=setup()
  expect(()=>claimAndIssueChallenge({...a.claimInput,record:a.claimed})).toThrow()
  expect(()=>claimAndIssueChallenge({...a.claimInput,confirmed:false})).toThrow()
 })
 it.each(['wrong-token','expired','wrong-site','wrong-organization','wrong-terminal','wrong-owner','inactive-phone','revoked-credential','http-origin','wrong-rp'] as const)('rejects %s claim',scenario=>{
  const a=setup(),i=a.claimInput
  const cases={
   'wrong-token':{token:setup().token},expired:{now:NOW+45_000},
   'wrong-site':{phone:{...phone,siteId:'site-other'}},'wrong-organization':{phone:{...phone,organizationId:'org-other'}},
   'wrong-terminal':{terminal:{...terminal,terminalId:'other-terminal'}},'wrong-owner':{credential:{...credential,employeeId:'other-employee'}},
   'inactive-phone':{phone:{...phone,active:false}},'revoked-credential':{credential:{...credential,active:false}},
   'http-origin':{origin:'http://attendance.example.invalid'},'wrong-rp':{rpId:'other.example.invalid'}
  }
  expect(()=>claimAndIssueChallenge({...i,...cases[scenario]})).toThrow()
 })
 it.each(['wrong-challenge','wrong-origin','wrong-rp','wrong-credential','wrong-type','no-up','no-uv','cross-origin'] as const)('rejects signed synthetic assertion with %s',async scenario=>{
  const a=setup()
  const cases={
   'wrong-challenge':{challenge:setup().challenge.challenge},'wrong-origin':{origin:'https://other.example.invalid'},'wrong-rp':{rpId:'other.example.invalid'},
   'wrong-credential':{credentialId:'other-key'},'wrong-type':{type:'webauthn.create'},'no-up':{userPresent:false},'no-uv':{userVerified:false},'cross-origin':{crossOrigin:true}
  }
  await expect(verifyAndConsumeChallenge({...a.consumeInput,assertion:synthetic({...a.payload,...cases[scenario]})})).rejects.toThrow()
 })
 it('rejects tampered signature and payload; permits retry with still-valid genuine fixture',async()=>{
  const a=setup(),signature=Buffer.from(a.consumeInput.assertion.signature)
  signature[0]^=1
  await expect(verifyAndConsumeChallenge({...a.consumeInput,assertion:{payload:a.payload,signature}})).rejects.toThrow()
  await expect(verifyAndConsumeChallenge({...a.consumeInput,assertion:{...a.consumeInput.assertion,payload:{...a.payload,userVerified:false}}})).rejects.toThrow()
  expect((await verifyAndConsumeChallenge(a.consumeInput)).consumed.state).toBe('consumed')
 })
 it.each(['terminal','site','org','employee','session','credential','action','request-key','confirmation','revoked','expired'] as const)('rejects finishing with altered %s',async scenario=>{
  const a=setup(),i=a.consumeInput
  const cases={
   terminal:{terminal:{...terminal,terminalId:'terminal-other'}},
   site:{terminal:{...terminal,siteId:'site-other'},phone:{...phone,siteId:'site-other'}},
   org:{terminal:{...terminal,organizationId:'org-other'},phone:{...phone,organizationId:'org-other'},credential:{...credential,organizationId:'org-other'}},
   employee:{phone:{...phone,employeeId:'employee-other'},credential:{...credential,employeeId:'employee-other'}},
   session:{phone:{...phone,sessionId:'session-other'}},credential:{credential:{...credential,credentialId:'credential-other'}},
   action:{action:'out' as const},'request-key':{requestKey:'request-fixture-0002'},confirmation:{confirmed:false},
   revoked:{credential:{...credential,active:false}},expired:{now:()=>NOW+60_000}
  }
  await expect(verifyAndConsumeChallenge({...i,...cases[scenario]})).rejects.toThrow()
 })
 it('rejects expiry during asynchronous signature verification',async()=>{
  const a=setup();let clock=NOW+1
  await expect(verifyAndConsumeChallenge({...a.consumeInput,now:()=>clock,verifier:{async verify(assertion,expected){
   const proof=await verifier.verify(assertion,expected);clock=NOW+60_000;return proof
  }}})).rejects.toThrow()
 })
 it('bounds deadlines by independently verified authority expiry',async()=>{
  const {record,token}=issueRendezvous({...terminal,expiresAt:NOW+20_000},NOW)
  expect(record.expiresAt).toBe(NOW+20_000)
  const {challenge}=claimAndIssueChallenge({record,token,...intent,terminal:{...terminal,expiresAt:NOW+20_000},phone:{...phone,expiresAt:NOW+10_000},...timing})
  expect(challenge.expiresAt).toBe(NOW+10_000)
  const a=setup()
  expect((await verifyAndConsumeChallenge({...a.consumeInput,phone:{...phone,expiresAt:NOW+2_000}})).commitDeadline).toBe(NOW+2_000)
 })
})
