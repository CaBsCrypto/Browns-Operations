// @vitest-environment node
import {createECDH,createPrivateKey,createHash,sign} from 'node:crypto'
import {describe,it,expect,vi} from 'vitest'
import {isoCBOR} from '@simplewebauthn/server/helpers'
import {verifyEnrollmentCandidate,verifyEnrollmentPossession,verifyTerminalAuthentication,type StoredCredential} from '../../lib/server/terminal-webauthn-adapter'
const scope={organizationId:'org-fixture',siteId:'site-fixture',employeeId:'employee-fixture'}
const rpId='attendance.example.invalid',origin='https://'+rpId
const challenge=Buffer.alloc(32,0xa1).toString('base64url')
const userHandle=Buffer.alloc(32,0xb2).toString('base64url')
const idBytes=Buffer.alloc(32,0xc3),credentialId=idBytes.toString('base64url')
const sessionScope={...scope,terminalId:'terminal-fixture',sessionId:'session-fixture',credentialId,action:'in' as const,requestKey:'request-fixture-0001'}
const expected={scope,challenge,origin,rpId,userHandle}
const authExpected={scope:sessionScope,challenge:Buffer.alloc(32,0xa2).toString('base64url'),origin,rpId}
// Deterministic synthetic authenticator key. TEST ONLY; no real credentials.
const d=Buffer.alloc(32,0x11),ec=createECDH('prime256v1');ec.setPrivateKey(d)
const point=ec.getPublicKey(),x=point.subarray(1,33),y=point.subarray(33,65)
const privateKey=createPrivateKey({format:'jwk',key:{kty:'EC',crv:'P-256',d:d.toString('base64url'),x:x.toString('base64url'),y:y.toString('base64url')}})
const coseKey=isoCBOR.encode(new Map<number,number|Uint8Array>([[1,2],[3,-7],[-1,1],[-2,x],[-3,y]]))
function hash(value:string|Buffer){return createHash('sha256').update(value).digest()}
function baseAuth(flags:number,counter:number,rp=rpId){
 const count=Buffer.alloc(4);count.writeUInt32BE(counter)
 return Buffer.concat([hash(rp),Buffer.from([flags]),count])
}
type ClientDelta={type?:string;challenge?:string;origin?:string;crossOrigin?:boolean;topOrigin?:string}
function client(type:string,chal:string,delta:ClientDelta={}){
 return Buffer.from(JSON.stringify({type,challenge:chal,origin,crossOrigin:false,...delta}))
}
function registration(options:{flags?:number;rp?:string;delta?:ClientDelta;fmt?:string}={}){
 const len=Buffer.alloc(2);len.writeUInt16BE(idBytes.length)
 const authData=Buffer.concat([baseAuth(options.flags??0x45,0,options.rp),Buffer.alloc(16),len,idBytes,coseKey])
 const attestationObject=isoCBOR.encode(new Map<string,any>([['fmt',options.fmt??'none'],['attStmt',new Map()],['authData',authData]]))
 return{id:credentialId,rawId:credentialId,type:'public-key' as const,clientExtensionResults:{},
  response:{clientDataJSON:client('webauthn.create',challenge,options.delta).toString('base64url'),attestationObject:Buffer.from(attestationObject).toString('base64url')}}
}
function authentication(options:{flags?:number;counter?:number;rp?:string;delta?:ClientDelta;handle?:string}={}){
 const authData=baseAuth(options.flags??0x05,1,options.rp)
 if(options.counter!==undefined)authData.writeUInt32BE(options.counter,33)
 const data=client('webauthn.get',authExpected.challenge,options.delta)
 const signature=sign('sha256',Buffer.concat([authData,hash(data)]),privateKey)
 return{id:credentialId,rawId:credentialId,type:'public-key' as const,clientExtensionResults:{},
  response:{clientDataJSON:data.toString('base64url'),authenticatorData:authData.toString('base64url'),signature:signature.toString('base64url'),userHandle:options.handle??userHandle}}
}
async function stored(reg=registration()):Promise<StoredCredential>{
 const result=await verifyEnrollmentCandidate(reg,expected)
 if(!result)throw new Error('synthetic registration fixture failed')
 // Test fixture only: activation in real system requires separate proof of possession.
 const possession=await verifyEnrollmentPossession(authentication({counter:0,flags:result.candidate.deviceType==='multiDevice'?0x0d:0x05}),authExpected,result.candidate)
 if(!possession)throw new Error('synthetic possession fixture failed')
 return{...possession.candidate,active:true}
}
describe('unrouted real WebAuthn library verification, synthetic authenticator only',()=>{
 it('accepts none-attestation candidate + independently signed assertion without network',async()=>{
  const network=vi.spyOn(globalThis,'fetch').mockRejectedValue(new Error('network prohibited'))
  try{
   const s=await stored()
   expect(s.deviceType).toBe('singleDevice')
   expect(s.credential.id).toBe(credentialId)
   expect(s.credential.counter).toBe(0)
   expect(s.scope).toEqual(scope)
   const result=await verifyTerminalAuthentication(authentication(),authExpected,s)
   expect(result).toEqual({proof:{challenge:authExpected.challenge,credentialId,origin,rpId,type:'webauthn.get',userPresent:true,userVerified:true,crossOrigin:false},newCounter:1,backedUp:false})
   expect(network).not.toHaveBeenCalled()
  }finally{network.mockRestore()}
 })
 it('requires separate fresh signed possession before emitting registration proof',async()=>{
  const result=await verifyEnrollmentCandidate(registration(),expected)
  expect(result).not.toBeNull()
  const pending=result!.candidate
  expect(await verifyEnrollmentPossession(authentication({delta:{challenge}}),{...authExpected,challenge},pending)).toBeNull()
  expect(await verifyEnrollmentPossession(authentication(),{...authExpected,scope:{...sessionScope,employeeId:'other'}},pending)).toBeNull()
  const active=await verifyEnrollmentPossession(authentication(),authExpected,pending)
  expect(active?.proof.challenge).toBe(challenge)
  expect(active?.candidate.credential.counter).toBe(1)
  expect(active?.candidate).not.toHaveProperty('registrationChallenge')
 })
 it.each(['challenge','type','origin','rp','up','uv','cross-origin-no-top','top-origin','wrong-format'] as const)('rejects registration with %s',async key=>{
  const cases={challenge:{delta:{challenge:authExpected.challenge}},type:{delta:{type:'webauthn.get'}},origin:{delta:{origin:'https://other.invalid'}},
   rp:{rp:'other.invalid'},up:{flags:0x44},uv:{flags:0x41},'cross-origin-no-top':{delta:{crossOrigin:true}},'top-origin':{delta:{topOrigin:'https://other.invalid'}},'wrong-format':{fmt:'packed'}}
  expect(await verifyEnrollmentCandidate(registration(cases[key]),expected)).toBeNull()
 })
 it('rejects mismatching attested credential ID and malformed input',async()=>{
  const a=registration(),id=Buffer.alloc(32,4).toString('base64url')
  expect(await verifyEnrollmentCandidate({...a,id,rawId:id},expected)).toBeNull()
  expect(await verifyEnrollmentCandidate({...a,response:{...a.response,attestationObject:'broken!'}},expected)).toBeNull()
 })
 it.each(['challenge','type','origin','rp','up','uv','cross-origin-no-top','top-origin','wrong-handle'] as const)('rejects signed assertion with %s',async key=>{
  const s=await stored()
  const cases={challenge:{delta:{challenge}},type:{delta:{type:'webauthn.create'}},origin:{delta:{origin:'https://other.invalid'}},
   rp:{rp:'other.invalid'},up:{flags:0x04},uv:{flags:0x01},'cross-origin-no-top':{delta:{crossOrigin:true}},'top-origin':{delta:{topOrigin:'https://other.invalid'}},'wrong-handle':{handle:Buffer.alloc(32,0xd4).toString('base64url')}}
  expect(await verifyTerminalAuthentication(authentication(cases[key]),authExpected,s)).toBeNull()
 })
 it('rejects signature corruption, changed credential ID, wrong stored ownership and revoked credential',async()=>{
  const s=await stored(),a=authentication(),signature=Buffer.from(a.response.signature,'base64url');signature[5]^=1
  expect(await verifyTerminalAuthentication({...a,response:{...a.response,signature:signature.toString('base64url')}},authExpected,s)).toBeNull()
  const id=Buffer.alloc(32,4).toString('base64url')
  expect(await verifyTerminalAuthentication({...a,id,rawId:id},authExpected,s)).toBeNull()
  expect(await verifyTerminalAuthentication(a,{...authExpected,scope:{...sessionScope,employeeId:'other'}},s)).toBeNull()
  expect(await verifyTerminalAuthentication(a,authExpected,{...s,active:false})).toBeNull()
  expect(await verifyTerminalAuthentication(a,authExpected,{...s,publicKeyRef:'other'})).toBeNull()
 })
 it('rejects repeated positive counter, accepts zero counters only as spec permits',async()=>{
  const s=await stored()
  expect(await verifyTerminalAuthentication(authentication({counter:1}),authExpected,{...s,credential:{...s.credential,counter:1}})).toBeNull()
  expect((await verifyTerminalAuthentication(authentication({counter:0}),authExpected,s))?.newCounter).toBe(0)
 })
 it('checks backup eligibility invariance, valid backup-state transitions and invalid flags',async()=>{
  const s=await stored(),multi=await stored(registration({flags:0x4d}))
  expect(multi.deviceType).toBe('multiDevice')
  expect(await verifyTerminalAuthentication(authentication({flags:0x0d}),authExpected,s)).toBeNull()
  expect((await verifyTerminalAuthentication(authentication({flags:0x1d}),authExpected,multi))?.backedUp).toBe(true)
  expect((await verifyTerminalAuthentication(authentication({flags:0x0d}),authExpected,{...multi,backedUp:true}))?.backedUp).toBe(false)
  expect(await verifyTerminalAuthentication(authentication({flags:0x15}),authExpected,s)).toBeNull()
 })
 it('allows absent userHandle only in preselected authenticated account scope',async()=>{
  const s=await stored(),a=authentication()
  delete (a.response as {userHandle?:string}).userHandle
  expect((await verifyTerminalAuthentication(a,authExpected,s))?.proof.credentialId).toBe(credentialId)
 })
})
