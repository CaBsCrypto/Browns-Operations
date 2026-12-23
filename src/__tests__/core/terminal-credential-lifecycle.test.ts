// @vitest-environment node
import {createPrivateKey,createPublicKey,sign,verify} from 'node:crypto'
import {describe,expect,it} from 'vitest'
import {newLifecycle,issueEnrollment,completeEnrollment,revokeCredential,isActiveCredential,type RegistrationVerifier,type RegistrationProof} from '../../lib/server/terminal-credential-lifecycle'

const NOW=1_700_000_000_000
const scope={organizationId:'org-fixture',siteId:'site-fixture',employeeId:'employee-fixture'}
const hr={organizationId:scope.organizationId,siteId:scope.siteId,actorId:'hr-fixture',canManageCredentials:true,active:true,expiresAt:NOW+120_000}
const identity={...scope,identityRef:'verified-identity-fixture',sessionId:'session-fixture',assurance:'enrollment' as const,active:true,expiresAt:NOW+120_000}
const origin='https://attendance.example.invalid',rpId='attendance.example.invalid'
const issue={hr,identity,mode:'initial' as const,confirmed:true,origin,rpId,now:NOW}
type Payload=Omit<RegistrationProof,'type'|'userPresent'|'userVerified'|'crossOrigin'>&{type:string;userPresent:boolean;userVerified:boolean;crossOrigin:boolean}
type Synthetic={payload:Payload;signature:Buffer}
// Known synthetic key, not a WebAuthn credential or attestation.
const privateKey=createPrivateKey({key:Buffer.from('302e020100300506032b657004220420'+'22'.repeat(32),'hex'),format:'der',type:'pkcs8'})
const publicKey=createPublicKey(privateKey)
function signed(payload:Payload):Synthetic{return{payload,signature:sign(null,Buffer.from(JSON.stringify(payload)),privateKey)}}
const verifier:RegistrationVerifier<Synthetic>={async verify({payload,signature}){
 if(!verify(null,Buffer.from(JSON.stringify(payload)),publicKey,signature)||payload.type!=='webauthn.create'||payload.userPresent!==true||payload.userVerified!==true||payload.crossOrigin!==false)return null
 return payload as RegistrationProof
}}
function fixture(){
 const initial=newLifecycle(scope),issued=issueEnrollment({state:initial,...issue})
 const payload={challenge:issued.challenge,credentialId:'credential-old',publicKeyRef:'key-old',origin,rpId,type:'webauthn.create',userPresent:true,userVerified:true,crossOrigin:false}
 const completion={state:issued.updated,hr,identity,confirmed:true,assertion:signed(payload),verifier,now:()=>NOW+1}
 return{initial,issued,payload,completion}
}
async function enrolled(){return completeEnrollment(fixture().completion)}

describe('unrouted credential enrollment/recovery lifecycle P0',()=>{
 it('issues, validates synthetic signature and activates one credential with versioned audit',async()=>{
  const a=fixture(),result=await completeEnrollment(a.completion)
  expect(a.issued.updated.version).toBe(1)
  expect(a.issued.audit).toMatchObject({event:'enrollment_issued',scope,actorId:hr.actorId,mode:'initial',version:1})
  expect(result.updated.version).toBe(2)
  expect(result.updated.grant).toBeNull()
  expect(isActiveCredential(result.updated,scope,'credential-old')).toBe(true)
  expect(isActiveCredential(result.updated,{...scope,employeeId:'other'},'credential-old')).toBe(false)
  expect(result.audit).toMatchObject({event:'credential_enrolled',mode:'initial',version:2})
  expect(JSON.stringify(result.audit)).not.toContain('verified-identity-fixture')
  expect(JSON.stringify(result.audit)).not.toContain('key-old')
  await expect(completeEnrollment({...a.completion,state:result.updated})).rejects.toThrow()
 })
 it.each(['role','inactive-hr','expired-hr','hr-site','org','employee','inactive-employee','expired-employee','confirmation','wrong-rp','http'] as const)('rejects unauthorized issuance: %s',scenario=>{
  const cases={
   role:{hr:{...hr,canManageCredentials:false}},'inactive-hr':{hr:{...hr,active:false}},'expired-hr':{hr:{...hr,expiresAt:NOW}},
   'hr-site':{hr:{...hr,siteId:'other'}},org:{identity:{...identity,organizationId:'other'}},employee:{identity:{...identity,employeeId:'other'}},
   'inactive-employee':{identity:{...identity,active:false}},'expired-employee':{identity:{...identity,expiresAt:NOW}},
   confirmation:{confirmed:false},'wrong-rp':{rpId:'other.example.invalid'},http:{origin:'http://attendance.example.invalid'}
  }
  expect(()=>issueEnrollment({state:newLifecycle(scope),...issue,...cases[scenario]})).toThrow()
 })
 it('does not replace live pending grant; expired grant can be reissued with fresh challenge',()=>{
  const a=fixture()
  expect(()=>issueEnrollment({state:a.issued.updated,...issue})).toThrow()
  const reissued=issueEnrollment({state:a.issued.updated,...issue,now:NOW+60_000})
  expect(reissued.challenge).not.toBe(a.issued.challenge)
  expect(reissued.updated.version).toBe(2)
 })
 it.each(['challenge','origin','rp','type','uv','up','cross-origin'] as const)('rejects signed synthetic registration with wrong %s',async scenario=>{
  const a=fixture()
  const changes={challenge:{challenge:fixture().issued.challenge},origin:{origin:'https://other.example.invalid'},rp:{rpId:'other.example.invalid'},type:{type:'webauthn.get'},uv:{userVerified:false},up:{userPresent:false},'cross-origin':{crossOrigin:true}}
  await expect(completeEnrollment({...a.completion,assertion:signed({...a.payload,...changes[scenario]})})).rejects.toThrow()
 })
 it('rejects altered signature and remains pending for legitimate retry',async()=>{
  const a=fixture(),signature=Buffer.from(a.completion.assertion.signature);signature[0]^=1
  await expect(completeEnrollment({...a.completion,assertion:{payload:a.payload,signature}})).rejects.toThrow()
  expect(a.issued.updated.grant).not.toBeNull()
  expect((await completeEnrollment(a.completion)).updated.grant).toBeNull()
 })
 it.each(['actor','session','identity','employee','confirmed','expired'] as const)('rejects changed completion %s',async key=>{
  const a=fixture()
  const cases={actor:{hr:{...hr,actorId:'other'}},session:{identity:{...identity,sessionId:'other'}},identity:{identity:{...identity,identityRef:'other'}},employee:{identity:{...identity,employeeId:'other'}},confirmed:{confirmed:false},expired:{now:()=>NOW+60_000}}
  await expect(completeEnrollment({...a.completion,...cases[key]})).rejects.toThrow()
 })
 it('rejects grant expiry during async verification',async()=>{
  const a=fixture();let clock=NOW+1
  await expect(completeEnrollment({...a.completion,now:()=>clock,verifier:{async verify(assertion,expected){const proof=await verifier.verify(assertion,expected);clock=NOW+60_000;return proof}}})).rejects.toThrow()
 })
 it('bounds grant and completion deadline to authority expiry',async()=>{
  const a=fixture(),issued=issueEnrollment({state:a.initial,...issue,hr:{...hr,expiresAt:NOW+500}})
  expect(issued.commitDeadline).toBe(NOW+500)
  expect((await completeEnrollment({...a.completion,identity:{...identity,expiresAt:NOW+100}})).commitDeadline).toBe(NOW+100)
 })
 it('requires revocation before recovery; rejects revoked credential; accepts distinct fresh key',async()=>{
  const a=await enrolled()
  expect(()=>issueEnrollment({state:a.updated,...issue,mode:'recovery'})).toThrow()
  expect(()=>issueEnrollment({state:a.updated,...issue})).toThrow()
  const revoke={state:a.updated,hr,credentialId:'credential-old',reason:'lost_device' as const,confirmed:true,now:NOW+2}
  expect(()=>revokeCredential({...revoke,hr:{...hr,canManageCredentials:false}})).toThrow()
  expect(()=>revokeCredential({...revoke,confirmed:false})).toThrow()
  const revoked=revokeCredential(revoke)
  expect(revoked.audit).toMatchObject({event:'credential_revoked',reason:'lost_device',version:3})
  expect(isActiveCredential(revoked.updated,scope,'credential-old')).toBe(false)
  expect(()=>revokeCredential({...revoke,state:revoked.updated})).toThrow()
  expect(()=>issueEnrollment({state:revoked.updated,...issue})).toThrow()
  const recoveryIdentity={...identity,identityRef:'fresh-supervised-ref',sessionId:'recovery-session',assurance:'supervised_recovery' as const}
  expect(()=>issueEnrollment({state:revoked.updated,...issue,mode:'recovery'})).toThrow()
  const recover=issueEnrollment({state:revoked.updated,...issue,mode:'recovery',identity:recoveryIdentity,now:NOW+3})
  const payload={...fixture().payload,challenge:recover.challenge}
  const completion={state:recover.updated,hr,identity:recoveryIdentity,confirmed:true,verifier,now:()=>NOW+4}
  await expect(completeEnrollment({...completion,assertion:signed({...payload,publicKeyRef:'new-key'})})).rejects.toThrow()
  await expect(completeEnrollment({...completion,assertion:signed({...payload,credentialId:'new-id'})})).rejects.toThrow()
  const fresh=await completeEnrollment({...completion,assertion:signed({...payload,credentialId:'new-id',publicKeyRef:'new-key'})})
  expect(isActiveCredential(fresh.updated,scope,'credential-old')).toBe(false)
  expect(isActiveCredential(fresh.updated,scope,'new-id')).toBe(true)
  expect(fresh.updated.credentials.map(c=>c.status)).toEqual(['revoked','active'])
  expect(fresh.audit).toMatchObject({event:'credential_enrolled',mode:'recovery',version:5})
 })
 it('recovery cannot be initial, and stale prior grants cannot complete in current state',async()=>{
  const a=fixture()
  expect(()=>issueEnrollment({state:a.initial,...issue,mode:'recovery'})).toThrow()
  const replacement=issueEnrollment({state:a.issued.updated,...issue,now:NOW+60_000})
  await expect(completeEnrollment({...a.completion,state:replacement.updated,now:()=>NOW+60_001})).rejects.toThrow()
 })
})
