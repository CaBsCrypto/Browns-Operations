// @vitest-environment node
import {installAtomicQaSchema} from '../../../qa/terminal-atomic-schema'
import {PGlite} from '@electric-sql/pglite'
import {readdirSync,readFileSync} from 'node:fs'
import {consumeIntegratedQaPasskey,lockIntegratedQaScope} from '../../../qa/terminal-attendance-integration'
import {createAttendanceHandler,appendAttendanceInTransaction} from '../../lib/server/people-attendance'
import {resolveAuthorizedContext} from '../../lib/server/session-context'
import {coreRepository} from '../../lib/server/core-api'
import {createManagementHandler} from '../../lib/server/management-kpis'
import {startAtomicNative} from '../../../qa/native-atomic'
import {createECDH,createPrivateKey,createHash,sign} from 'node:crypto'
import {isoCBOR} from '@simplewebauthn/server/helpers'
import {it,expect} from 'vitest'
import {consumeQaPasskey,recoverQaReceipt,revokeQaCredential} from '../../../qa/terminal-atomic-poc'
import {issueRendezvous,claimAndIssueChallenge} from '../../lib/server/terminal-passkey-contract'
import {withTenantTransaction,type TenantPool} from '../../lib/server/tenant-transaction'
import type {MarkAction} from '../../lib/server/people-attendance'
const now=Date.parse('2026-12-23T21:00:00Z'),clock=()=>new Date(now),expiresAt=now+60_000
const scope={organizationId:'qa-org',siteId:'qa-site',employeeId:'qa-employee'}
const session={subject:'qa-phone',activeOrganizationId:scope.organizationId,expiresAt:new Date(expiresAt).toISOString(),revoked:false}
const phone={...scope,sessionId:'qa-phone-session',active:true,expiresAt}
const terminal={organizationId:scope.organizationId,siteId:scope.siteId,terminalId:'qa-terminal',active:true,expiresAt}
const rpId='atomic.example.invalid',origin='https://'+rpId,userHandle=Buffer.alloc(32,9).toString('base64url'),credentialId=Buffer.alloc(32,8).toString('base64url')
// Synthetic deterministic TEST-ONLY P-256 private key. Actual verifier computes signature.
const ecdh=createECDH('prime256v1'),d=Buffer.alloc(32,0x11);ecdh.setPrivateKey(d)
const point=ecdh.getPublicKey(),x=point.subarray(1,33),y=point.subarray(33,65)
const privateKey=createPrivateKey({format:'jwk',key:{kty:'EC',crv:'P-256',d:d.toString('base64url'),x:x.toString('base64url'),y:y.toString('base64url')}})
const cose=isoCBOR.encode(new Map<number,number|Uint8Array>([[1,2],[3,-7],[-1,1],[-2,x],[-3,y]]))
const hash=(x:string|Buffer|Uint8Array)=>createHash('sha256').update(x).digest()
const identity=(i:{requestKey:string;challengeId:string;terminal:{terminalId:string};action:MarkAction})=>({requestKey:i.requestKey,challengeId:i.challengeId,terminalId:i.terminal.terminalId,credentialId,action:i.action})
const assertion=(challenge:string,counter:number)=>{
 const count=Buffer.alloc(4);count.writeUInt32BE(counter)
 const auth=Buffer.concat([hash(rpId),Buffer.from([5]),count]),cd=Buffer.from(JSON.stringify({type:'webauthn.get',challenge,origin,crossOrigin:false}))
 const signature=sign('sha256',Buffer.concat([auth,hash(cd)]),privateKey)
 return {id:credentialId,rawId:credentialId,type:'public-key' as const,clientExtensionResults:{},response:{clientDataJSON:cd.toString('base64url'),authenticatorData:auth.toString('base64url'),signature:signature.toString('base64url'),userHandle}}
}
async function makeFixture(integrated=false){
 const native=process.env.BROWNS_ATOMIC_NATIVE==='1'?await startAtomicNative():null
 const embedded=native?null:new PGlite(),db=native?.admin??embedded!
 // Standalone branch uses empty operations_core for the existing role guard.
 // Integrated branch applies actual migrations to a new synthetic DB only.
 if(integrated){
  for(const file of readdirSync('db/migrations').filter(f=>f.endsWith('.sql')).sort())await db.exec(readFileSync('db/migrations/'+file,'utf8'))
 }else await db.exec('CREATE SCHEMA operations_core')
 await installAtomicQaSchema(db)
 if(integrated)await db.exec(`GRANT SELECT ON ALL TABLES IN SCHEMA operations_core TO qa_atomic;
 GRANT SELECT,UPDATE ON operations_core.organization,operations_core.site,operations_core.membership,operations_core.employee TO qa_atomic;
 GRANT INSERT ON operations_core.attendance_event,operations_core.audit_event TO qa_atomic;
 INSERT INTO operations_core.organization(id,name) VALUES('qa-org','Fictional A'),('other-org','Fictional B');
 INSERT INTO operations_core.site(organization_id,id,name) VALUES('qa-org','qa-site','Fictional Site A'),('other-org','qa-site','Fictional Site B');
 INSERT INTO operations_core.membership(organization_id,id,subject,role,organization_wide) VALUES('qa-org','qa-member','qa-phone','employee',true),('qa-org','qa-manager-member','qa-manager','manager',true),('other-org','other-member','other-phone','employee',true);
 INSERT INTO operations_core.employee(organization_id,id,site_id,employee_code,display_name,membership_id) VALUES('qa-org','qa-employee','qa-site','QA1','Fictional Person A','qa-member'),('other-org','qa-employee','qa-site','QA2','Fictional Person B','other-member');`)

 await db.query("INSERT INTO qa_passkey.employee VALUES('qa-org','qa-site','qa-employee','qa-phone','qa-phone-session',true),('other-org','qa-site','qa-employee','other-phone','other-session',true)")
 for(const org of ['qa-org','other-org'])await db.query("INSERT INTO qa_passkey.credential VALUES($1,'qa-site','qa-employee',$2,$3,$4,$5,$6,$7,0,'singleDevice',false,true)",[org,credentialId,Buffer.from(cose).toString('hex'),hash(cose).toString('hex'),origin,rpId,userHandle])
 if(!native)await db.exec('SET ROLE qa_atomic')
 let tail=Promise.resolve(),failAudit=false,loseCommit=false,expireAfterAudit=false,expired=false
 const pool:TenantPool={connect:async()=>{
  let unlock:()=>void=()=>{}
  const conn=native?await native.pool.connect():null
  if(!native){const previous=tail;tail=new Promise<void>(r=>{unlock=r});await previous}
  return {query:async<T>(q:string,p?:readonly unknown[])=>{
   if(failAudit&&q.includes("INSERT INTO qa_passkey.audit")){failAudit=false;throw new Error('synthetic audit failure')}
   const result=conn?await conn.query<T>(q,p):await db.query<T>(q,p?[...p]:undefined)
   if(expireAfterAudit&&q.includes('INSERT INTO qa_passkey.audit')){expireAfterAudit=false;expired=true}
   if(loseCommit&&q==='COMMIT'){loseCommit=false;throw new Error('synthetic lost commit acknowledgement')}
   return result
  },release:async(discard:boolean)=>{if(conn)await conn.release(discard);else unlock()}}
 }}
 async function issue(action:MarkAction,key:string,counter=1){
  const rv=issueRendezvous(terminal,now),{challenge}=claimAndIssueChallenge({record:rv.record,token:rv.token,terminal,phone,credential:{organizationId:scope.organizationId,employeeId:scope.employeeId,credentialId,active:true},action,requestKey:key,confirmed:true,rpId,origin,now})
  await withTenantTransaction(pool,session,async(sql,deadline)=>{
   const expectedSequence=integrated?(await lockIntegratedQaScope(sql,deadline,session,phone,clock)).sequence:null
   await sql.query("INSERT INTO qa_passkey.challenge(organization_id,site_id,employee_id,credential_id,id,state,record,expected_attendance_sequence) VALUES($1,$2,$3,$4,$5,'pending',$6::jsonb,$7)",[scope.organizationId,scope.siteId,scope.employeeId,credentialId,challenge.id,JSON.stringify(challenge),expectedSequence])
  },clock)
  return {session,phone,terminal,action,requestKey:key,challengeId:challenge.id,confirmed:true,assertion:assertion(challenge.challenge,counter)}
 }
 async function snapshot(){
  return withTenantTransaction(pool,session,async sql=>({
    receipts:(await sql.query<{count:number}>('SELECT count(*)::int AS count FROM qa_passkey.receipt')).rows[0].count,
    marks:(await sql.query<{count:number}>("SELECT count(*)::int AS count FROM qa_passkey.audit WHERE event='mark'")).rows[0].count,
    consumed:(await sql.query<{count:number}>("SELECT count(*)::int AS count FROM qa_passkey.challenge WHERE state='consumed'")).rows[0].count,
    registry:(await sql.query<{counter:string;active:boolean}>('SELECT counter::text,active FROM qa_passkey.credential')).rows[0]
  }),clock)
 }
 const adminChange=(sql:string)=>db.exec(native?sql:'RESET ROLE; '+sql+'; SET ROLE qa_atomic')
 const racePair=async<A,B>(first:()=>Promise<A>,second:()=>Promise<B>,table:'qa_passkey.employee'|'operations_core.employee'='qa_passkey.employee'):Promise<[PromiseSettledResult<A>,PromiseSettledResult<B>]>=>{
  if(native)return native.racePair(first,second,table)
  // PGlite has one serialized connection. The real contention claim is
  // native only; explicitly sequence mixed HTTP/contract callers here.
  if(table==='operations_core.employee'){
   const [a]=await Promise.allSettled([first()])
   const [b]=await Promise.allSettled([second()])
   return [a,b]
  }
  return Promise.allSettled([first(),second()])
 }
 async function actualSnapshot(){
  return withTenantTransaction(pool,session,async sql=>({
   events:(await sql.query<{id:string;action:string;source:string;sequence:number}>('SELECT id,action,source,sequence FROM operations_core.attendance_event ORDER BY sequence')).rows,
   audits:(await sql.query<{count:number}>("SELECT count(*)::int AS count FROM operations_core.audit_event WHERE resource_type='attendance_event'")).rows[0].count
  }),clock)
 }
 // Test-only DDL; current migration constraint is deliberately verified to reject passkey first.
 const enableSyntheticPasskey=()=>adminChange(`ALTER TABLE operations_core.attendance_event DROP CONSTRAINT attendance_source_terminal;
 ALTER TABLE operations_core.attendance_event ADD CONSTRAINT attendance_source_terminal CHECK((source='session' AND terminal_id IS NULL) OR (source IN ('terminal_qr','terminal_code','terminal_passkey') AND terminal_id IS NOT NULL))`)
 return {pool,issue,snapshot,racePair,actualSnapshot,enableSyntheticPasskey,unsafeGrant:async()=>{await adminChange('GRANT TRUNCATE ON qa_passkey.receipt TO qa_atomic')},restoreGrant:async()=>{await adminChange('REVOKE TRUNCATE ON qa_passkey.receipt FROM qa_atomic')},
 missingForce:async()=>{await adminChange('ALTER TABLE qa_passkey.receipt NO FORCE ROW LEVEL SECURITY')},restoreForce:async()=>{await adminChange('ALTER TABLE qa_passkey.receipt FORCE ROW LEVEL SECURITY')},
 ownerRole:async()=>{await adminChange('ALTER TABLE qa_passkey.receipt OWNER TO qa_atomic')},failNextAudit:()=>{failAudit=true},loseNextCommit:()=>{loseCommit=true},clockExpiringAfterAudit:()=>{expireAfterAudit=true;return()=>new Date(expired?expiresAt:now)},close:()=>native?native.close():embedded!.close()}
}
it('serializes two concurrent callers, consumes once, rejects duplicate key and recovers exact receipt',async()=>{
 const f=await makeFixture()
 try{
  const input=await f.issue('in','qa-atomic-request-0001')
  const results=await f.racePair(()=>consumeQaPasskey(f.pool,input,clock),()=>consumeQaPasskey(f.pool,input,clock))
  expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1)
  const receipt=(results.find(r=>r.status==='fulfilled') as PromiseFulfilledResult<Awaited<ReturnType<typeof consumeQaPasskey>>>).value
  expect(await recoverQaReceipt(f.pool,session,phone,identity(input),clock)).toEqual(receipt)
  for(const mismatch of [{action:'out' as const},{challengeId:'wrong'},{terminalId:'other'},{credentialId:'other'}])await expect(recoverQaReceipt(f.pool,session,phone,{...identity(input),...mismatch},clock)).rejects.toThrow()
  const duplicate=await f.issue('out',input.requestKey,2)
  await expect(consumeQaPasskey(f.pool,duplicate,clock)).rejects.toThrow()
  expect(await f.snapshot()).toEqual({receipts:1,marks:1,consumed:1,registry:{counter:'1',active:true}})
  const next=await f.issue('out','qa-atomic-request-0002',2)
  expect((await consumeQaPasskey(f.pool,next,clock)).sequence).toBe(2)
  expect(await f.snapshot()).toMatchObject({receipts:2,marks:2,consumed:2,registry:{counter:'2'}})
 }finally{await f.close()}
},30000)
it('rechecks revocation before verification; race outcomes serialized, committed original receipt remains recoverable',async()=>{
 const f=await makeFixture()
 try{
  const first=await f.issue('in','qa-atomic-revoke-0001')
  await consumeQaPasskey(f.pool,first,clock)
  const next=await f.issue('out','qa-atomic-revoke-0002',2)
  const hr={...session,subject:'qa-hr'}
  const [revoked,mark]=await f.racePair(()=>revokeQaCredential(f.pool,hr,phone,clock),()=>consumeQaPasskey(f.pool,next,clock))
  expect(revoked.status).toBe('fulfilled');expect(mark.status).toBe('rejected')
  expect(await f.snapshot()).toEqual({receipts:1,marks:1,consumed:1,registry:{counter:'1',active:false}})
  expect((await recoverQaReceipt(f.pool,session,phone,identity(first),clock)).sequence).toBe(1)
 }finally{await f.close()}
},30000)
it('rolls back all writes after synthetic audit failure, then recovers after lost commit response',async()=>{
 const f=await makeFixture()
 try{
  const input=await f.issue('in','qa-atomic-rollback-0001')
  f.failNextAudit()
  await expect(consumeQaPasskey(f.pool,input,clock)).rejects.toThrow('synthetic audit failure')
  expect(await f.snapshot()).toEqual({receipts:0,marks:0,consumed:0,registry:{counter:'0',active:true}})
  f.loseNextCommit()
  await expect(consumeQaPasskey(f.pool,input,clock)).rejects.toMatchObject({code:'COMMIT_UNKNOWN'})
  expect((await recoverQaReceipt(f.pool,session,phone,identity(input),clock)).sequence).toBe(1)
  expect(await f.snapshot()).toMatchObject({receipts:1,marks:1,consumed:1,registry:{counter:'1'}})
 }finally{await f.close()}
},30000)
it('rejects wrong tenant/session, stale counter, invalid progression and tampered signature',async()=>{
 const f=await makeFixture()
 try{
  const input=await f.issue('in','qa-atomic-scope-0001')
  await expect(consumeQaPasskey(f.pool,{...input,session:{...session,activeOrganizationId:'other-org'}},clock)).rejects.toThrow()
  await expect(consumeQaPasskey(f.pool,{...input,phone:{...phone,sessionId:'wrong'}},clock)).rejects.toThrow()
  await expect(consumeQaPasskey(f.pool,{...input,assertion:{...input.assertion,response:{...input.assertion.response,signature:'AAAA'}}},clock)).rejects.toThrow()
  await consumeQaPasskey(f.pool,input,clock)
  const wrong=await f.issue('in','qa-atomic-scope-0002',2)
  await expect(consumeQaPasskey(f.pool,wrong,clock)).rejects.toThrow()
  const stale=await f.issue('out','qa-atomic-scope-0003',1)
  await expect(consumeQaPasskey(f.pool,stale,clock)).rejects.toThrow()
  await expect(recoverQaReceipt(f.pool,{...session,activeOrganizationId:'other-org'},phone,identity(input),clock)).rejects.toThrow()
  const other={...phone,organizationId:'other-org',sessionId:'other-session'}
  await expect(recoverQaReceipt(f.pool,{...session,activeOrganizationId:'other-org',subject:'other-phone'},other,identity(input),clock)).rejects.toThrow()
  expect(await f.snapshot()).toMatchObject({receipts:1,marks:1,consumed:1,registry:{counter:'1'}})
 }finally{await f.close()}
},30000)
it('mark wins opposite race ordering; revocation prevents later marks; expiry before commit rolls back',async()=>{
 const f=await makeFixture()
 try{
  const input=await f.issue('in','qa-atomic-race-0001')
  const expired=f.clockExpiringAfterAudit()
  await expect(consumeQaPasskey(f.pool,input,expired)).rejects.toMatchObject({code:'INVALID_SESSION'})
  expect(await f.snapshot()).toEqual({receipts:0,marks:0,consumed:0,registry:{counter:'0',active:true}})
  const [marked,revoked]=await f.racePair(()=>consumeQaPasskey(f.pool,input,clock),()=>revokeQaCredential(f.pool,{...session,subject:'qa-hr'},phone,clock))
  expect(marked.status).toBe('fulfilled');expect(revoked.status).toBe('fulfilled')
  expect(await f.snapshot()).toEqual({receipts:1,marks:1,consumed:1,registry:{counter:'1',active:false}})
  const next=await f.issue('out','qa-atomic-race-0002',2)
  await expect(consumeQaPasskey(f.pool,next,clock)).rejects.toThrow()
  expect((await recoverQaReceipt(f.pool,session,phone,identity(input),clock)).sequence).toBe(1)
 }finally{await f.close()}
},30000)
it('actual QA schema rejects unsafe grants and missing FORCE RLS before touching records',async()=>{
 const f=await makeFixture()
 try{
  const input=await f.issue('in','qa-atomic-guard-0001')
  await f.unsafeGrant()
  await expect(consumeQaPasskey(f.pool,input,clock)).rejects.toThrow('Synthetic atomic transaction rejected')
  await f.restoreGrant()
  await f.missingForce()
  await expect(consumeQaPasskey(f.pool,input,clock)).rejects.toThrow('Synthetic atomic transaction rejected')
  await f.restoreForce()
  expect(await f.snapshot()).toEqual({receipts:0,marks:0,consumed:0,registry:{counter:'0',active:true}})
  await f.ownerRole()
  await expect(consumeQaPasskey(f.pool,input,clock)).rejects.toThrow('Synthetic atomic transaction rejected')
  expect(await f.snapshot()).toMatchObject({receipts:0,marks:0,consumed:0})
 }finally{await f.close()}
},30000)
it('forced QA RLS filters unscoped SELECT and blocks cross-tenant INSERT and UPDATE',async()=>{
 const f=await makeFixture()
 try{
  await withTenantTransaction(f.pool,session,async sql=>{
   expect((await sql.query<{organization_id:string}>('SELECT organization_id FROM qa_passkey.employee')).rows).toEqual([{organization_id:scope.organizationId}])
   expect((await sql.query<{organization_id:string}>('SELECT organization_id FROM qa_passkey.credential')).rows).toEqual([{organization_id:scope.organizationId}])
   expect((await sql.query('UPDATE qa_passkey.credential SET active=false WHERE organization_id=$1 RETURNING credential_id',['other-org'])).rows).toEqual([])
  },clock)
  await expect(withTenantTransaction(f.pool,session,sql=>sql.query("INSERT INTO qa_passkey.challenge(organization_id,site_id,employee_id,credential_id,id,state,record) VALUES('other-org','qa-site','qa-employee',$1,'other-test','pending','{}')",[credentialId]),clock)).rejects.toThrow(/row-level security/i)
  await expect(withTenantTransaction(f.pool,session,sql=>sql.query("UPDATE qa_passkey.credential SET organization_id='other-org' WHERE organization_id='qa-org'"),clock)).rejects.toThrow(/row-level security/i)
  const connection=await f.pool.connect()
  try{
   for(const table of ['employee','credential','challenge','receipt','audit'])expect((await connection.query('SELECT * FROM qa_passkey.'+table)).rows).toEqual([])
  }finally{await connection.release(false)}
  const otherSession={...session,activeOrganizationId:'other-org',subject:'other-phone'}
  const other=await withTenantTransaction(f.pool,otherSession,async sql=>{
   expect((await sql.query<{organization_id:string}>('SELECT organization_id FROM qa_passkey.employee')).rows).toEqual([{organization_id:'other-org'}])
   return sql.query<{organization_id:string;active:boolean}>('SELECT organization_id,active FROM qa_passkey.credential')
  },clock)
  expect(other.rows).toEqual([{organization_id:'other-org',active:true}])
 }finally{await f.close()}
},30000)

it('actual migrated attendance rejects unsupported source; disposable extension connects proof to one atomic domain event/audit',async()=>{
 const f=await makeFixture(true)
 try{
  const input=await f.issue('in','qa-integrated-entry-0001')
  await expect(consumeIntegratedQaPasskey(f.pool,{...input,session:{...session,activeOrganizationId:'other-org',subject:'other-phone'}},clock)).rejects.toThrow()
  await expect(consumeIntegratedQaPasskey(f.pool,{...input,phone:{...phone,employeeId:'other-employee'}},clock)).rejects.toThrow()
  await expect(consumeIntegratedQaPasskey(f.pool,input,clock)).rejects.toThrow()
  expect(await f.actualSnapshot()).toEqual({events:[],audits:0})
  expect(await f.snapshot()).toEqual({receipts:0,marks:0,consumed:0,registry:{counter:'0',active:true}})
  await f.enableSyntheticPasskey()
  // Failure after actual domain event/audit and before QA commit must roll back both.
  f.failNextAudit()
  await expect(consumeIntegratedQaPasskey(f.pool,input,clock)).rejects.toThrow('synthetic audit failure')
  expect(await f.actualSnapshot()).toEqual({events:[],audits:0})
  expect(await f.snapshot()).toEqual({receipts:0,marks:0,consumed:0,registry:{counter:'0',active:true}})
  f.loseNextCommit()
  await expect(consumeIntegratedQaPasskey(f.pool,input,clock)).rejects.toMatchObject({code:'COMMIT_UNKNOWN'})
  const recovered=await recoverQaReceipt(f.pool,session,phone,identity(input),clock)
  expect(await f.actualSnapshot()).toEqual({events:[{id:recovered.id,action:'in',source:'terminal_passkey',sequence:1}],audits:1})
  const domain=createAttendanceHandler({sessions:{readVerifiedSession:async()=>session},pool:f.pool,now:clock,allowedOrigin:origin})
  const domainReceipt=await domain(new Request(origin+'/attendance?siteId=qa-site&requestKey='+input.requestKey))
  expect(domainReceipt.status).toBe(200)
  expect((await domainReceipt.json()).data).toMatchObject({id:recovered.id,employeeId:'qa-employee',source:'terminal_passkey',sequence:1})
  await expect(consumeIntegratedQaPasskey(f.pool,input,clock)).rejects.toThrow()
  expect(await f.snapshot()).toMatchObject({receipts:1,marks:1,consumed:1,registry:{counter:'1'}})
 }finally{await f.close()}
},30000)
it('code and synthetic passkey use one real sequence; manager aggregates actual marks, revoked proof cannot append',async()=>{
 const f=await makeFixture(true)
 try{
  await f.enableSyntheticPasskey()
  const code=createAttendanceHandler({sessions:{readVerifiedSession:async()=>session},pool:f.pool,now:clock,allowedOrigin:origin,terminal:{method:'code',deviceId:'qa-code-terminal',employeeId:scope.employeeId}})
  const mark=async(action:MarkAction,key:string)=>{
   const r=await code(new Request(origin+'/attendance?siteId=qa-site',{method:'POST',headers:{origin,'content-type':'application/json','idempotency-key':key},body:JSON.stringify({action,confirmed:true,claimedDeviceAt:null})}))
   expect(r.status).toBe(201);return (await r.json()).data
  }
  const codeEntry=await mark('in','qa-integrated-code-0001')
  expect(codeEntry).toMatchObject({sequence:1,source:'terminal_code'})
  const b1=await f.issue('break_start','qa-integrated-passkey-0001')
  const started=await consumeIntegratedQaPasskey(f.pool,b1,clock)
  expect(started.sequence).toBe(2)
  const b2=await f.issue('break_end','qa-integrated-passkey-0002',2)
  expect((await consumeIntegratedQaPasskey(f.pool,b2,clock)).sequence).toBe(3)
  const codeExit=await mark('out','qa-integrated-code-0002')
  expect(codeExit).toMatchObject({sequence:4,source:'terminal_code'})
  const manager=createManagementHandler({pool:f.pool,now:clock,sessions:{readVerifiedSession:async()=>({...session,subject:'qa-manager'})}})
  const r=await manager(new Request(origin+'/management?siteId=qa-site&from=2026-12-23&to=2026-12-23'))
  expect(r.status).toBe(200)
  expect((await r.json()).data.operational).toMatchObject({active_people:1,attendance_in:1,attendance_out:1,break_start:1,break_end:1})
  expect(await f.actualSnapshot()).toMatchObject({events:[{sequence:1,source:'terminal_code'},{sequence:2,source:'terminal_passkey'},{sequence:3,source:'terminal_passkey'},{sequence:4,source:'terminal_code'}],audits:4})
  const next=await f.issue('in','qa-integrated-revoked-0001',3)
  await revokeQaCredential(f.pool,{...session,subject:'qa-hr'},phone,clock)
  await expect(consumeIntegratedQaPasskey(f.pool,next,clock)).rejects.toThrow()
  expect((await f.actualSnapshot()).events).toHaveLength(4)
  expect((await recoverQaReceipt(f.pool,session,phone,identity(b1),clock)).id).toBe(started.id)
 }finally{await f.close()}
},30000)
it('trusted append primitive rejects malformed provenance and mismatched replay metadata even with same digest',async()=>{
 const f=await makeFixture(true)
 try{
  const input:Parameters<typeof appendAttendanceInTransaction>[2]={siteId:'qa-site',action:'in',claimed:null,requestKey:'qa-primitive-guard-0001',digest:'a'.repeat(64),
    provenance:{source:'terminal_code',terminalId:'qa-code-terminal',employeeId:scope.employeeId}}
  const provenance=input.provenance
  const append=(extra:Record<string,unknown>={})=>withTenantTransaction(f.pool,session,async(sql,deadline)=>{
   const resolved=await resolveAuthorizedContext(new Request(origin+'/internal'),{action:'attendance:self',siteId:'qa-site',targetSubject:session.subject},{sessions:{readVerifiedSession:async()=>session},repository:coreRepository(sql),now:clock})
   if(!resolved.ok)throw Error('Synthetic context rejected')
   if(resolved.context.membershipExpiresAt)deadline(resolved.context.membershipExpiresAt)
   return appendAttendanceInTransaction(sql,resolved.context,{...input,...extra},clock)
  },clock)
  for(const malformed of [
   {provenance:{...provenance,employeeId:null}},
   {provenance:{...provenance,terminalId:null}},
   {provenance:{...provenance,source:'unknown_source'}},
   {provenance:null},{siteId:null},{requestKey:1234567890123456},{digest:{toString:()=>input.digest}}
  ])await expect(append(malformed)).rejects.toMatchObject({status:400})
  expect(await f.actualSnapshot()).toEqual({events:[],audits:0})
  const original=await append()
  expect(original.replay).toBe(false)
  expect(await append()).toEqual({receipt:original.receipt,replay:true})
  for(const mismatch of [
   {provenance:{...provenance,source:'terminal_qr'}},{provenance:{...provenance,terminalId:'other-terminal'}},
   {action:'out'},{digest:'b'.repeat(64)}
  ])await expect(append(mismatch)).rejects.toMatchObject({status:409})
  expect(await f.actualSnapshot()).toEqual({events:[{id:original.receipt.id,sequence:1,action:'in',source:'terminal_code'}],audits:1})
 }finally{await f.close()}
},30000)

it.each(['code-first','passkey-first'] as const)('mixed migrated attendance employee lock race: %s; exactly one entry, later valid transitions and revocation',async order=>{
 const f=await makeFixture(true)
 try{
  await f.enableSyntheticPasskey()
  const handler=createAttendanceHandler({sessions:{readVerifiedSession:async()=>session},pool:f.pool,now:clock,allowedOrigin:origin,terminal:{method:'code',deviceId:'qa-code-terminal',employeeId:scope.employeeId}})
  const mark=(action:MarkAction,key:string)=>handler(new Request(origin+'/attendance?siteId=qa-site',{method:'POST',headers:{origin,'content-type':'application/json','idempotency-key':key},body:JSON.stringify({action,confirmed:true,claimedDeviceAt:null})}))
  const input=await f.issue('in','qa-mixed-passkey-entry-0001')
  // Same real attendance employee row, not the auxiliary QA employee row.
  // Native harness observes pg_blocking_pids before releasing first holder.
  const codeEntry=()=>mark('in','qa-mixed-code-entry-0001')
  const passkeyEntry=()=>consumeIntegratedQaPasskey(f.pool,input,clock)
  let winsCode:boolean,winningId:string
  if(order==='code-first'){
   const [code,passkey]=await f.racePair(codeEntry,passkeyEntry,'operations_core.employee')
   expect(code.status).toBe('fulfilled');expect(passkey.status).toBe('rejected')
   expect((passkey as PromiseRejectedResult).reason).toMatchObject({message:'Synthetic attendance revision changed'})
   const value=(code as PromiseFulfilledResult<Response>).value
   expect(value.status).toBe(201)
   winningId=(await value.json()).data.id;winsCode=true
   const replay=await codeEntry();expect(replay.status).toBe(200);expect((await replay.json()).data.id).toBe(winningId)
   // Invalid competing progression leaves the still-pending credential proof unconsumed.
   expect(await f.snapshot()).toEqual({receipts:0,marks:0,consumed:0,registry:{counter:'0',active:true}})
  }else{
   const [passkey,code]=await f.racePair(passkeyEntry,codeEntry,'operations_core.employee')
   expect(passkey.status).toBe('fulfilled');expect(code.status).toBe('fulfilled')
   const value=(code as PromiseFulfilledResult<Response>).value;expect(value.status).toBe(409)
   winningId=(passkey as PromiseFulfilledResult<Awaited<ReturnType<typeof consumeIntegratedQaPasskey>>>).value.id;winsCode=false
   await expect(passkeyEntry()).rejects.toThrow()
   expect((await recoverQaReceipt(f.pool,session,phone,identity(input),clock)).id).toBe(winningId)
   expect(await f.snapshot()).toEqual({receipts:1,marks:1,consumed:1,registry:{counter:'1',active:true}})
  }
  expect(await f.actualSnapshot()).toEqual({events:[{id:winningId,sequence:1,action:'in',source:winsCode?'terminal_code':'terminal_passkey'}],audits:1})
  const receiptKey=winsCode?'qa-mixed-code-entry-0001':input.requestKey
  const domainReceipt=await handler(new Request(origin+'/attendance?siteId=qa-site&requestKey='+receiptKey))
  expect(domainReceipt.status).toBe(200);expect((await domainReceipt.json()).data.id).toBe(winningId)
  // In either winner ordering, the opposite lane can legally advance sequence.
  if(winsCode){
   const next=await f.issue('break_start','qa-mixed-passkey-break-0001',1)
   expect((await consumeIntegratedQaPasskey(f.pool,next,clock)).sequence).toBe(2)
  }else{
   const next=await mark('break_start','qa-mixed-code-break-0001');expect(next.status).toBe(201);expect((await next.json()).data.sequence).toBe(2)
  }
  const revokedProof=await f.issue('break_end','qa-mixed-passkey-revoked-0001',2)
  await revokeQaCredential(f.pool,{...session,subject:'qa-hr'},phone,clock)
  await expect(consumeIntegratedQaPasskey(f.pool,revokedProof,clock)).rejects.toThrow()
  expect((await f.actualSnapshot()).events).toHaveLength(2)
  const end=await mark('break_end','qa-mixed-code-break-end');expect(end.status).toBe(201);expect((await end.json()).data.sequence).toBe(3)
  const out=await mark('out','qa-mixed-code-exit-0001');expect(out.status).toBe(201);expect((await out.json()).data.sequence).toBe(4)
  const actual=await f.actualSnapshot()
  expect(actual.events.map(e=>[e.sequence,e.action,e.source])).toEqual([
   [1,'in',winsCode?'terminal_code':'terminal_passkey'],[2,'break_start',winsCode?'terminal_passkey':'terminal_code'],[3,'break_end','terminal_code'],[4,'out','terminal_code']])
  expect(actual.audits).toBe(4)
  const manager=createManagementHandler({pool:f.pool,now:clock,sessions:{readVerifiedSession:async()=>({...session,subject:'qa-manager'})}})
  const report=await manager(new Request(origin+'/management?siteId=qa-site&from=2026-12-23&to=2026-12-23'))
  expect(report.status).toBe(200)
  expect((await report.json()).data.operational).toMatchObject({active_people:1,attendance_in:1,attendance_out:1,break_start:1,break_end:1})
 }finally{await f.close()}
},30000)
it('issued sequence makes losing entry proof permanently stale after intervening code marks return to outside',async()=>{
 const f=await makeFixture(true)
 try{
  await f.enableSyntheticPasskey()
  const handler=createAttendanceHandler({sessions:{readVerifiedSession:async()=>session},pool:f.pool,now:clock,allowedOrigin:origin,terminal:{method:'code',deviceId:'qa-code-terminal',employeeId:scope.employeeId}})
  const mark=(action:MarkAction,key:string)=>handler(new Request(origin+'/attendance?siteId=qa-site',{method:'POST',headers:{origin,'content-type':'application/json','idempotency-key':key},body:JSON.stringify({action,confirmed:true,claimedDeviceAt:null})}))
  const original=await f.issue('in','qa-revision-stale-entry-01',1)
  // Integrated challenge cannot be consumed through the standalone QA lane.
  await expect(consumeQaPasskey(f.pool,original,clock)).rejects.toThrow()
  // Locked issuance persisted revision 0. Runtime cannot rewrite that binding.
  await expect(withTenantTransaction(f.pool,session,sql=>sql.query('UPDATE qa_passkey.challenge SET expected_attendance_sequence=99 WHERE id=$1',[original.challengeId]),clock)).rejects.toThrow(/permission denied/i)
  const [code,proof]=await f.racePair(()=>mark('in','qa-revision-code-entry-01'),()=>consumeIntegratedQaPasskey(f.pool,original,clock),'operations_core.employee')
  expect(code.status).toBe('fulfilled');expect((code as PromiseFulfilledResult<Response>).value.status).toBe(201)
  expect(proof.status).toBe('rejected');expect((proof as PromiseRejectedResult).reason).toMatchObject({message:'Synthetic attendance revision changed'})
  for(const [action,key] of [['break_start','qa-revision-code-break01'],['break_end','qa-revision-code-break02'],['out','qa-revision-code-exit-01']] as const)expect((await mark(action,key)).status).toBe(201)
  // Same session, unexpired challenge, still active credential, counter=0:
  // entry is a valid transition again, but the old signed proof is stale.
  await expect(consumeIntegratedQaPasskey(f.pool,original,clock)).rejects.toThrow('Synthetic attendance revision changed')
  expect(await f.snapshot()).toEqual({receipts:0,marks:0,consumed:0,registry:{counter:'0',active:true}})
  expect((await f.actualSnapshot()).events).toHaveLength(4)
  const fresh=await f.issue('in','qa-revision-fresh-entry-01',1)
  // A transient rollback with unchanged monotonic sequence permits exact
  // retry of this fresh proof; original stale proof never regains validity.
  f.failNextAudit()
  await expect(consumeIntegratedQaPasskey(f.pool,fresh,clock)).rejects.toThrow('synthetic audit failure')
  expect((await f.actualSnapshot()).events).toHaveLength(4)
  const accepted=await consumeIntegratedQaPasskey(f.pool,fresh,clock)
  expect(accepted.sequence).toBe(5)
  expect(await recoverQaReceipt(f.pool,session,phone,identity(fresh),clock)).toEqual(accepted)
  expect(await f.snapshot()).toEqual({receipts:1,marks:1,consumed:1,registry:{counter:'1',active:true}})
  expect((await f.actualSnapshot()).audits).toBe(5)
 }finally{await f.close()}
},30000)
