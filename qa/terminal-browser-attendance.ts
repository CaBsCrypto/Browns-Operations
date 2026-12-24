// Disposable browser/attendance integration fixture. Never connect to an external
// DB, expose credentials as a route, or infer identity from browser data.
import {PGlite} from '@electric-sql/pglite'
import {readdirSync,readFileSync} from 'node:fs'
import {installAtomicQaSchema} from './terminal-atomic-schema'
import {lockIntegratedQaScope} from './terminal-attendance-integration'
import {issueRendezvous,claimAndIssueChallenge} from '../src/lib/server/terminal-passkey-contract'
import type {StoredCredential} from '../src/lib/server/terminal-webauthn-adapter'
import {withTenantTransaction,type TenantPool} from '../src/lib/server/tenant-transaction'
import {createTerminalAttendanceHandler} from '../src/lib/server/terminal-attendance'
import {createAttendanceHandler,type MarkAction} from '../src/lib/server/people-attendance'
import {createManagementHandler} from '../src/lib/server/management-kpis'

export async function makeVirtualBrowserAttendanceFixture(stored:StoredCredential,now:number){
 const db=new PGlite()
 const scope=stored.scope, {organizationId:org,siteId:site,employeeId:employee}=scope
 const expiresAt=now+120_000
 let current=now
 const clock=()=>new Date(current)
 const session={subject:'browser-qa-phone-subject',activeOrganizationId:org,expiresAt:new Date(expiresAt).toISOString(),revoked:false}
 const codeSession={...session,subject:'browser-qa-code-subject'}
 const codeEmployee='browser-qa-code-employee', terminalId='browser-qa-shared-terminal'
 const phone={...scope,sessionId:'browser-qa-phone-session',active:true,expiresAt}
 const terminal={organizationId:org,siteId:site,terminalId,active:true,expiresAt}
 const credentialId=stored.credential.id
 try{
  for(const file of readdirSync('db/migrations').filter(f=>f.endsWith('.sql')).sort())await db.exec(readFileSync('db/migrations/'+file,'utf8'))
  await installAtomicQaSchema(db)
  await db.exec(`GRANT SELECT ON ALL TABLES IN SCHEMA operations_core TO qa_atomic;
   GRANT SELECT,UPDATE ON operations_core.organization,operations_core.site,operations_core.membership,operations_core.employee TO qa_atomic;
   GRANT INSERT ON operations_core.attendance_event,operations_core.audit_event TO qa_atomic;
   ALTER TABLE operations_core.attendance_event DROP CONSTRAINT attendance_source_terminal;
   ALTER TABLE operations_core.attendance_event ADD CONSTRAINT attendance_source_terminal CHECK((source='session' AND terminal_id IS NULL) OR (source IN ('terminal_qr','terminal_code','terminal_passkey') AND terminal_id IS NOT NULL));`)
  await db.query("INSERT INTO operations_core.organization(id,name) VALUES($1,'Fictional Browser QA')",[org])
  await db.query("INSERT INTO operations_core.site(organization_id,id,name) VALUES($1,$2,'Fictional Shared Site')",[org,site])
  await db.query("INSERT INTO operations_core.membership(organization_id,id,subject,role,organization_wide) VALUES($1,'browser-qa-phone-member',$2,'employee',true),($1,'browser-qa-code-member',$3,'employee',true),($1,'browser-qa-manager-member','browser-qa-manager','manager',true)",[org,session.subject,codeSession.subject])
  await db.query("INSERT INTO operations_core.employee(organization_id,id,site_id,employee_code,display_name,membership_id) VALUES($1,$2,$3,'QA1','Fictional phone user','browser-qa-phone-member'),($1,$4,$3,'QA2','Fictional code user','browser-qa-code-member')",[org,employee,site,codeEmployee])
  await db.query("INSERT INTO qa_passkey.employee VALUES($1,$2,$3,$4,$5,true)",[org,site,employee,session.subject,phone.sessionId])
  // Verified independently by enrollment and possession before this fixture call.
  // The registry is seeded by test authority, not a production enrollment flow.
  await db.query("INSERT INTO qa_passkey.credential VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,true)",[
   org,site,employee,credentialId,Buffer.from(stored.credential.publicKey).toString('hex'),stored.publicKeyRef,stored.origin,stored.rpId,stored.userHandle,stored.credential.counter,stored.deviceType,stored.backedUp])
  await db.exec('SET ROLE qa_atomic')
  const pool:TenantPool={connect:async()=>({query:async<T>(q:string,p?:readonly unknown[])=>db.query<T>(q,p?[...p]:undefined),release:async()=>{}})}
  const issue=async(requestKey:string,confirmed=true,action:MarkAction='in')=>{
   const rv=issueRendezvous(terminal,current)
   const {challenge}=claimAndIssueChallenge({...rv,terminal,phone,credential:{organizationId:org,employeeId:employee,credentialId,active:true},action,requestKey,confirmed,origin:stored.origin,rpId:stored.rpId,now:current})
   await withTenantTransaction(pool,session,async(sql,deadline)=>{
    const {sequence}=await lockIntegratedQaScope(sql,deadline,session,phone,clock)
    await sql.query("INSERT INTO qa_passkey.challenge(organization_id,site_id,employee_id,credential_id,id,state,record,expected_attendance_sequence) VALUES($1,$2,$3,$4,$5,'pending',$6::jsonb,$7)",[org,site,employee,credentialId,challenge.id,JSON.stringify(challenge),sequence])
   },clock)
   return {challenge,input:{session,phone,terminal,action,requestKey,challengeId:challenge.id,confirmed}}
  }
  const snapshot=()=>withTenantTransaction(pool,session,async sql=>({
   events:(await sql.query<{id:string;employee_id:string;source:string;terminal_id:string;sequence:number}>("SELECT id,employee_id,source,terminal_id,sequence FROM operations_core.attendance_event ORDER BY employee_id")).rows,
   audits:(await sql.query<{count:number}>("SELECT count(*)::int AS count FROM operations_core.audit_event WHERE resource_type='attendance_event'")).rows[0].count,
   receipts:(await sql.query<{count:number}>("SELECT count(*)::int AS count FROM qa_passkey.receipt")).rows[0].count,
   marks:(await sql.query<{count:number}>("SELECT count(*)::int AS count FROM qa_passkey.audit")).rows[0].count,
   consumed:(await sql.query<{count:number}>("SELECT count(*)::int AS count FROM qa_passkey.challenge WHERE state='consumed'")).rows[0].count,
   counter:(await sql.query<{counter:string}>("SELECT counter::text FROM qa_passkey.credential")).rows[0].counter
  }),clock)
  const code=createTerminalAttendanceHandler({pool,now:clock,allowedOrigin:stored.origin,
   terminalAuthority:{readVerifiedTerminal:async()=>({deviceId:terminalId,organizationId:org,siteId:site,expiresAt:session.expiresAt,active:true})},
   verifier:{verify:async input=>input.method==='code'&&input.credential==='fictional-code-only'&&input.selectedEmployeeId===codeEmployee
    ?{subject:codeSession.subject,employeeId:codeEmployee,organizationId:org,siteId:site,deviceId:terminalId,method:'code',expiresAt:codeSession.expiresAt,revoked:false}:null}})
  const codeMark=(selectedEmployeeId:string,confirmed:boolean,requestKey:string)=>code(new Request(stored.origin+'/terminal',{
   method:'POST',headers:{origin:stored.origin,'content-type':'application/json','idempotency-key':requestKey},
   body:JSON.stringify({method:'code',credential:'fictional-code-only',selectedEmployeeId,action:'in',confirmed,claimedDeviceAt:null})
  }))
  const receipt=(subject:string,requestKey:string)=>createAttendanceHandler({pool,now:clock,allowedOrigin:stored.origin,sessions:{readVerifiedSession:async()=>({...session,subject})}})(new Request(stored.origin+'/attendance?'+new URLSearchParams({siteId:site,requestKey})))
  const manager=()=>{const day=clock().toISOString().slice(0,10);return createManagementHandler({pool,now:clock,sessions:{readVerifiedSession:async()=>({...session,subject:'browser-qa-manager'})}})(new Request(stored.origin+'/management?'+new URLSearchParams({siteId:site,from:day,to:day})))}
  return {pool,session,codeSession,phone,terminal,codeEmployee,credentialId,clock,advanceTo:(time:number)=>{current=time},issue,snapshot,codeMark,receipt,manager,close:()=>db.close()}
 }catch(e){await db.close();throw e}
}
