// @vitest-environment node
// Explicit opt-in, disposable browser virtual authenticator only. No physical credentials.
import {spawn,execFileSync,type ChildProcess} from 'node:child_process'
import {createServer} from 'node:https'
import {createHash,randomBytes} from 'node:crypto'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {it,expect} from 'vitest'
import type {AuthenticationResponseJSON,RegistrationResponseJSON} from '@simplewebauthn/server'
import {verifyEnrollmentCandidate,verifyEnrollmentPossession,verifyTerminalAuthentication,type StoredCredential} from '../../lib/server/terminal-webauthn-adapter'
import {issueRendezvous,claimAndIssueChallenge,verifyAndConsumeChallenge} from '../../lib/server/terminal-passkey-contract'
import {makeVirtualBrowserAttendanceFixture} from '../../../qa/terminal-browser-attendance'
import {consumeIntegratedQaPasskey} from '../../../qa/terminal-attendance-integration'
import {recoverQaReceipt} from '../../../qa/terminal-atomic-poc'

const enabled=process.env.BROWNS_BROWSER_WEBAUTHN_QA==='1'
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms))
const random=()=>randomBytes(32).toString('base64url')
const scope={organizationId:'browser-qa-org',siteId:'browser-qa-site',employeeId:'browser-qa-employee'}
const NOW=1_700_000_000_000
async function terminate(child:ChildProcess|null){
 if(!child||child.exitCode!==null||child.signalCode!==null)return
 const done=new Promise<void>(r=>child.once('exit',()=>r()))
 child.kill('SIGTERM')
 if(!await Promise.race([done.then(()=>true),sleep(3000).then(()=>false)])){
  child.kill('SIGKILL')
  if(!await Promise.race([done.then(()=>true),sleep(3000).then(()=>false)]))throw Error('Owned Chrome did not stop')
 }
}
it.skipIf(!enabled)('localhost HTTPS actual browser WebAuthn API with a disposable virtual authenticator',async()=>{
 const executable=process.env.BROWNS_QA_CHROMIUM
 if(!executable)throw Error('Set BROWNS_QA_CHROMIUM to the reviewed existing Chrome binary')
 const directory=await mkdtemp(join(tmpdir(),'browns-webauthn-'))
 const workDeadline=Date.now()+30_000
 const remaining=(limit:number)=>Math.max(1,Math.min(limit,workDeadline-Date.now()))
 let chrome:ChildProcess|null=null,ws:WebSocket|null=null
 let server:ReturnType<typeof createServer>|null=null
 try{
  // New short-lived localhost cert; only its exact public-key SPKI is accepted
  // by this isolated Chrome process. Never globally disable TLS checks.
  const key=join(directory,'localhost.key'),cert=join(directory,'localhost.crt')
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-keyout',key,'-out',cert,'-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost'],{stdio:'ignore',timeout:5000})
  const pub=execFileSync('openssl',['x509','-in',cert,'-pubkey','-noout'],{timeout:5000})
  const der=execFileSync('openssl',['pkey','-pubin','-outform','der'],{input:pub,timeout:5000})
  const spki=createHash('sha256').update(der).digest('base64')
  server=createServer({key:await readFile(key),cert:await readFile(cert)},(req,res)=>{
   res.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'")
   res.setHeader('Cache-Control','no-store')
   if(req.url!=='/'||req.method!=='GET'){res.writeHead(404).end();return}
   res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end('<!doctype html><title>Disposable synthetic WebAuthn QA</title><main>Virtual authenticator only</main>')
  })
  await new Promise<void>((resolve,reject)=>{server!.once('error',reject);server!.listen(0,'127.0.0.1',resolve)})
  const address=server.address()
  if(!address||typeof address==='string')throw Error('Invalid loopback server')
  const origin='https://localhost:'+address.port,rpId='localhost'
  const version=execFileSync(executable,['--version'],{encoding:'utf8',timeout:5000}).trim()
  // Restricted ephemeral browser. This execution environment needs no-sandbox;
  // it is not a production browser setup. Only locally authored fixture HTML.
  chrome=spawn(executable,['--headless=new','--no-sandbox','--disable-dev-shm-usage','--disable-background-networking','--disable-sync','--disable-component-update','--no-first-run','--no-default-browser-check','--no-pings',
   '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost',
   '--ignore-certificate-errors-spki-list='+spki,'--remote-debugging-address=127.0.0.1','--remote-debugging-port=0','--user-data-dir='+join(directory,'profile'),'about:blank'],{stdio:['ignore','ignore','pipe']})
  const port=await new Promise<number>((resolve,reject)=>{
   let stderr=''
   const timer=setTimeout(()=>reject(Error('Owned Chrome did not expose CDP port')),remaining(10_000))
   chrome!.once('error',e=>{clearTimeout(timer);reject(e)})
   chrome!.once('exit',()=>{clearTimeout(timer);reject(Error('Owned Chrome exited before CDP'))})
   chrome!.stderr!.on('data',b=>{stderr+=String(b);const m=stderr.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//);if(m){clearTimeout(timer);resolve(Number(m[1]))}})
  })
  const targets=await (await fetch('http://127.0.0.1:'+port+'/json/list',{signal:AbortSignal.timeout(remaining(5000))})).json() as {type:string;webSocketDebuggerUrl:string}[]
  const target=targets.find(t=>t.type==='page')
  if(!target||!target.webSocketDebuggerUrl.startsWith('ws://127.0.0.1:'+port+'/'))throw Error('No owned CDP page')
  ws=new WebSocket(target.webSocketDebuggerUrl)
  const socket=ws
  await new Promise<void>((resolve,reject)=>{
   const cleanup=()=>{clearTimeout(timer);socket.removeEventListener('open',opened);socket.removeEventListener('error',failed);socket.removeEventListener('close',failed)}
   const opened=()=>{cleanup();resolve()}
   const failed=()=>{cleanup();reject(Error('CDP socket closed or failed before opening'))}
   const timer=setTimeout(()=>{cleanup();reject(Error('CDP socket open timeout'))},remaining(5000))
   socket.addEventListener('open',opened,{once:true})
   socket.addEventListener('error',failed,{once:true})
   socket.addEventListener('close',failed,{once:true})
  })
  let serial=0
  const pending=new Map<number,{resolve:(value:any)=>void;reject:(reason:Error)=>void}>()
  let socketFailure:Error|null=null
  const failPending=(reason:Error)=>{
   socketFailure=reason
   for(const item of pending.values())item.reject(reason)
   pending.clear()
  }
  socket.addEventListener('close',()=>failPending(Error('CDP socket closed')))
  socket.addEventListener('error',()=>failPending(Error('CDP socket failed')))
  socket.addEventListener('message',event=>{
   try{
    const message=JSON.parse(String(event.data)),item=pending.get(message.id)
    if(item){pending.delete(message.id);message.error?item.reject(Error('CDP '+message.error.message)):item.resolve(message.result)}
   }catch{failPending(Error('Invalid CDP message'))}
  })
  const send=(method:string,params:Record<string,unknown>={})=>new Promise<any>((resolve,reject)=>{
   if(socketFailure||socket.readyState!==WebSocket.OPEN||Date.now()>=workDeadline){reject(socketFailure??Error('CDP socket unavailable or deadline exceeded'));return}
   const id=++serial
   const timer=setTimeout(()=>{if(pending.delete(id))reject(Error('CDP timeout '+method))},remaining(10_000))
   pending.set(id,{resolve:value=>{clearTimeout(timer);resolve(value)},reject:reason=>{clearTimeout(timer);reject(reason)}})
   try{socket.send(JSON.stringify({id,method,params}))}catch{failPending(Error('CDP send failed'))}
  })
  const evaluate=async<T>(expression:string):Promise<T>=>{
   const value=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,userGesture:true})
   if(value.exceptionDetails)throw Error('Browser WebAuthn evaluation failed: '+value.exceptionDetails.text)
   return value.result.value as T
  }
  await send('Page.enable')
  await send('Network.enable')
  await send('Page.navigate',{url:origin+'/'})
  for(let i=0;i<80;i++){
   if(await evaluate<boolean>('location.origin==='+JSON.stringify(origin)+'&&isSecureContext&&document.readyState==="complete"'))break
   await sleep(50)
  }
  expect(await evaluate('({origin:location.origin,secure:isSecureContext,api:typeof navigator.credentials.create})')).toEqual({origin,secure:true,api:'function'})
  await send('WebAuthn.enable',{enableUI:false})
  const {authenticatorId}=await send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}})
  const registrationChallenge=random(),userHandle=random()
  const creationOptions={challenge:registrationChallenge,rp:{name:'Disposable QA',id:rpId},user:{id:userHandle,name:'test-only',displayName:'Synthetic fixture'},pubKeyCredParams:[{type:'public-key',alg:-7}],timeout:8000,attestation:'none',authenticatorSelection:{residentKey:'required',userVerification:'required'}}
  const registration=await evaluate<RegistrationResponseJSON>(`(async()=>{const opts=PublicKeyCredential.parseCreationOptionsFromJSON(${JSON.stringify(creationOptions)});return (await navigator.credentials.create({publicKey:opts})).toJSON()})()`)
  const expected={challenge:registrationChallenge,scope,origin,rpId,userHandle}
  expect(await verifyEnrollmentCandidate(registration,{...expected,challenge:random()})).toBeNull()
  const candidate=await verifyEnrollmentCandidate(registration,expected)
  expect(candidate).not.toBeNull()
  const credentialId=candidate!.candidate.credential.id
  const authenticate=async(challenge:string,verification='required')=>{
   const options={challenge,rpId,allowCredentials:[{type:'public-key',id:credentialId}],userVerification:verification,timeout:8000}
   return evaluate<AuthenticationResponseJSON>(`(async()=>{const opts=PublicKeyCredential.parseRequestOptionsFromJSON(${JSON.stringify(options)});return (await navigator.credentials.get({publicKey:opts})).toJSON()})()`)
  }
  const possessionChallenge=random()
  const possessionAssertion=await authenticate(possessionChallenge)
  const possession=await verifyEnrollmentPossession(possessionAssertion,{challenge:possessionChallenge,scope:{...scope,credentialId},origin,rpId},candidate!.candidate)
  expect(possession?.proof.challenge).toBe(registrationChallenge)
  const stored:StoredCredential={...possession!.candidate,active:true}
  const phone={...scope,sessionId:'browser-qa-session',active:true,expiresAt:NOW+120_000}
  const terminal={organizationId:scope.organizationId,siteId:scope.siteId,terminalId:'browser-qa-terminal',active:true,expiresAt:NOW+120_000}
  const credential={organizationId:scope.organizationId,employeeId:scope.employeeId,credentialId,active:true}
  const intent={terminal,phone,credential,action:'in' as const,requestKey:'browser-qa-request-0001',confirmed:true}
  const rv=issueRendezvous(terminal,NOW)
  const {challenge}=claimAndIssueChallenge({...rv,...intent,origin,rpId,now:NOW})
  const assertion=await authenticate(challenge.challenge)
  const authExpected={challenge:challenge.challenge,scope:challenge.scope,origin,rpId}
  expect(await verifyTerminalAuthentication(assertion,{...authExpected,challenge:random()},stored)).toBeNull()
  expect(await verifyTerminalAuthentication(assertion,{...authExpected,origin:'https://other.invalid',rpId:'other.invalid'},stored)).toBeNull()
  const good=await verifyTerminalAuthentication(assertion,authExpected,stored)
  expect(good?.proof.userVerified).toBe(true)
  expect(Buffer.from(assertion.response.authenticatorData,'base64url')[32]&4).toBe(4)
  const broken=Buffer.from(assertion.response.signature,'base64url');broken[broken.length-1]^=1
  expect(await verifyTerminalAuthentication({...assertion,response:{...assertion.response,signature:broken.toString('base64url')}},authExpected,stored)).toBeNull()
  if(good!.newCounter>0)expect(await verifyTerminalAuthentication(assertion,authExpected,{...stored,credential:{...stored.credential,counter:good!.newCounter}})).toBeNull()
  const verify={verify:async(a:AuthenticationResponseJSON,e:typeof authExpected)=>(await verifyTerminalAuthentication(a,e,stored))?.proof??null}
  const consume={record:challenge,...intent,assertion,verifier:verify,now:()=>NOW+1}
  await expect(verifyAndConsumeChallenge({...consume,now:()=>challenge.expiresAt})).rejects.toThrow()
  const accepted=await verifyAndConsumeChallenge(consume)
  expect(accepted.consumed.state).toBe('consumed')
  await expect(verifyAndConsumeChallenge({...consume,record:accepted.consumed})).rejects.toThrow()
  // Seed only a disposable migrated synthetic DB with the independently
  // possessed virtual credential. The next browser assertion is consumed by
  // the existing locked verifier + actual attendance domain in one transaction.
  const f=await makeVirtualBrowserAttendanceFixture(stored,NOW)
  try{
   const empty=await f.snapshot()
   expect(empty).toEqual({events:[],audits:0,receipts:0,marks:0,consumed:0,counter:String(stored.credential.counter)})
   await expect(f.issue('browser-qa-unconfirmed-01',false)).rejects.toThrow()
   const cancelled=await f.issue('browser-qa-cancelled-0001')
   const cancelOptions={challenge:cancelled.challenge.challenge,rpId,allowCredentials:[{type:'public-key',id:credentialId}],userVerification:'required',timeout:8000}
   expect(await evaluate<string>(`(async()=>{const controller=new AbortController();controller.abort();try{await navigator.credentials.get({publicKey:PublicKeyCredential.parseRequestOptionsFromJSON(${JSON.stringify(cancelOptions)}),signal:controller.signal});return 'unexpected-success'}catch(e){return e.name}})()`)).toBe('AbortError')
   expect(await f.snapshot()).toEqual(empty)
   expect((await f.receipt(f.session.subject,cancelled.input.requestKey)).status).toBe(404)
   const integrated=await f.issue('browser-qa-attendance-01')
   const browserAssertion=await authenticate(integrated.challenge.challenge)
   const input={...integrated.input,assertion:browserAssertion}
   const consumeIntegrated=(args= input)=>consumeIntegratedQaPasskey(f.pool,args,f.clock)
   await expect(consumeIntegrated({...input,confirmed:false})).rejects.toThrow()
   await expect(consumeIntegrated({...input,session:f.codeSession})).rejects.toThrow()
   await expect(consumeIntegrated({...input,phone:{...f.phone,employeeId:f.codeEmployee}})).rejects.toThrow()
   const wrongCredential=random()
   await expect(consumeIntegrated({...input,assertion:{...browserAssertion,id:wrongCredential,rawId:wrongCredential}})).rejects.toThrow()
   expect(await f.snapshot()).toEqual(empty)
   const mark=await consumeIntegrated()
   const recovered=await recoverQaReceipt(f.pool,f.session,f.phone,{requestKey:input.requestKey,challengeId:input.challengeId,terminalId:f.terminal.terminalId,credentialId,action:'in'},f.clock)
   expect(recovered).toEqual(mark)
   expect(mark).toMatchObject({employee_id:scope.employeeId,action:'in',sequence:1})
   const domainReceipt=await f.receipt(f.session.subject,input.requestKey)
   expect(domainReceipt.status).toBe(200)
   expect((await domainReceipt.json()).data).toMatchObject({id:mark.id,employeeId:scope.employeeId,source:'terminal_passkey',terminalId:f.terminal.terminalId})
   await expect(consumeIntegrated()).rejects.toThrow()
   expect((await f.receipt(f.codeSession.subject,input.requestKey)).status).toBe(404)
   // Same trusted terminal, independent no-phone code user. The test verifier
   // has only the fictional pair; selected identity is not itself authority.
   expect((await f.codeMark(scope.employeeId,true,'browser-qa-code-wrong-01')).status).toBe(401)
   expect((await f.codeMark(f.codeEmployee,false,'browser-qa-code-cancel-1')).status).toBe(400)
   const code=await f.codeMark(f.codeEmployee,true,'browser-qa-code-mark-01')
   expect(code.status).toBe(201)
   const codeMark=(await code.json()).data
   expect(codeMark).toMatchObject({employeeId:f.codeEmployee,source:'terminal_code',terminalId:f.terminal.terminalId,sequence:1})
   const codeReplay=await f.codeMark(f.codeEmployee,true,'browser-qa-code-mark-01')
   expect(codeReplay.status).toBe(200)
   expect((await codeReplay.json()).data.id).toBe(codeMark.id)
   expect((await f.receipt(f.session.subject,'browser-qa-code-mark-01')).status).toBe(404)
   const manager=await f.manager()
   expect(manager.status).toBe(200)
   expect((await manager.json()).data.operational).toMatchObject({active_people:2,attendance_in:2,attendance_out:0,break_start:0,break_end:0})
   const final=await f.snapshot()
   expect(final).toMatchObject({events:[{id:codeMark.id,employee_id:f.codeEmployee,source:'terminal_code',terminal_id:f.terminal.terminalId,sequence:1},{id:mark.id,employee_id:scope.employeeId,source:'terminal_passkey',terminal_id:f.terminal.terminalId,sequence:1}],audits:2,receipts:1,marks:1,consumed:1})
   expect(Number(final.counter)).toBe(Buffer.from(browserAssertion.response.authenticatorData,'base64url').readUInt32BE(33))
   const expired=await f.issue('browser-qa-expiry-00001',true,'out')
   const expiredAssertion=await authenticate(expired.challenge.challenge)
   // Independently establish valid signature/current counter for this exact out
   // intent (current revision 1). Only the challenge expires, not the session.
   expect(await verifyTerminalAuthentication(expiredAssertion,{challenge:expired.challenge.challenge,scope:expired.challenge.scope,origin,rpId},{...stored,credential:{...stored.credential,counter:Number(final.counter)}})).not.toBeNull()
   f.advanceTo(expired.challenge.expiresAt)
   await expect(consumeIntegratedQaPasskey(f.pool,{...expired.input,assertion:expiredAssertion},f.clock)).rejects.toThrow()
   expect(await f.snapshot()).toEqual(final)
   expect((await f.receipt(f.session.subject,expired.input.requestKey)).status).toBe(404)
   console.log('Integrated browser attendance fixture: one real virtual assertion -> locked receipt/audit/domain event, second fictional code user -> same terminal; two entries in management; cancellation, unconfirmed, wrong identity/credential, cross-receipt, replay and expiry checked.')
  }finally{await f.close()}
  // The virtual authenticator is configured to report UV=false, not a physical biometric.
  await send('WebAuthn.setUserVerified',{authenticatorId,isUserVerified:false})
  const noUvChallenge=random()
  const noUv=await authenticate(noUvChallenge,'discouraged')
  expect(Buffer.from(noUv.response.authenticatorData,'base64url')[32]&4).toBe(0)
  expect(await verifyTerminalAuthentication(noUv,{...authExpected,challenge:noUvChallenge},{...stored,credential:{...stored.credential,counter:good!.newCounter}})).toBeNull()
  await send('WebAuthn.removeVirtualAuthenticator',{authenticatorId})
  // Deliberately interrupt a pending CDP command; it must fail on socket close,
  // not remain pending until the per-command timeout. Cleanup still owns Chrome.
  const interrupted=expect(send('Runtime.evaluate',{expression:'new Promise(()=>{})',awaitPromise:true})).rejects.toThrow(/CDP socket (closed|failed)/)
  socket.close()
  await interrupted
  console.log('Browser WebAuthn fixture:',version,'HTTPS secure context; virtual CTAP2 registration, distinct possession, signed assertion, wrong challenge, combined origin+RP mismatch, tampered signature, expiry, consumed replay, UV=false rejected; pending CDP close rejected. No physical biometric.')
 }finally{
  try{ws?.close()}catch{/* Owned Chrome is still stopped below. */}
  let stopped=false
  try{await terminate(chrome);stopped=true}finally{
   if(server)await new Promise<void>(resolve=>{server!.closeAllConnections();server!.close(()=>resolve())})
   if(stopped)await rm(directory,{recursive:true,force:true})
  }
 }
},45_000)
