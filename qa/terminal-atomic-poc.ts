// UNROUTED, disposable synthetic SQL lab. This schema is deliberately not part
// of db/migrations. Standalone receipts never enter operations_core; the
// optional unrouted integration callback is only used in disposable migrated QA.
import {randomUUID,createHash} from 'node:crypto'
import type {AuthenticationResponseJSON} from '@simplewebauthn/server'
import {withTenantTransaction,type TenantPool,type SqlExecutor} from '../src/lib/server/tenant-transaction'
import {verifyAndConsumeChallenge,claimAndIssueChallenge,type VerifiedPhone,type VerifiedTerminal} from '../src/lib/server/terminal-passkey-contract'
import {verifyTerminalAuthentication,type StoredCredential} from '../src/lib/server/terminal-webauthn-adapter'
import {allowedMark,type MarkAction} from '../src/lib/server/people-attendance'
import type {VerifiedSession} from '../src/lib/server/session-context'

type Challenge=ReturnType<typeof claimAndIssueChallenge>['challenge']
type Receipt={id:string;employee_id:string;site_id:string;action:MarkAction;sequence:number;request_key:string;received_at:string}
type Registry={credential_id:string;public_key_hex:string;public_key_ref:string;origin:string;rp_id:string;user_handle:string;counter:string;device_type:'singleDevice'|'multiDevice';backed_up:boolean;active:boolean}
export type QaAtomicInput={session:VerifiedSession;phone:VerifiedPhone;terminal:VerifiedTerminal;challengeId:string;action:MarkAction;requestKey:string;confirmed:boolean;assertion:AuthenticationResponseJSON}
function require(condition:unknown):asserts condition{if(!condition)throw new Error('Synthetic atomic transaction rejected')}
const fields='id,employee_id,site_id,action,sequence,request_key,received_at::text'
type ReceiptIdentity={requestKey:string;challengeId:string;terminalId:string;credentialId:string;action:MarkAction}
function requestDigest(phone:VerifiedPhone,id:ReceiptIdentity){
 return createHash('sha256').update(JSON.stringify([phone.organizationId,phone.siteId,phone.employeeId,phone.sessionId,id.terminalId,id.credentialId,id.action,id.requestKey,id.challengeId])).digest('hex')
}
// This lab uses a separate schema; the production helper's operations_core
// check alone is NOT enough. Refuse an owner, bypass role, unsafe table or
// missing expected schema/table set before touching any QA record.
async function assertQaRole(sql:SqlExecutor){
 const row=(await sql.query<{unsafe:boolean;tables:number}>(`SELECT r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR has_schema_privilege(current_user,'qa_passkey','CREATE') OR
 EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='qa_passkey' AND c.relkind IN ('r','p') AND (pg_has_role(current_user,c.relowner,'MEMBER') OR has_table_privilege(current_user,c.oid,'TRUNCATE') OR NOT c.relrowsecurity OR NOT c.relforcerowsecurity))
 AS unsafe,
 (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='qa_passkey' AND c.relkind IN ('r','p') AND c.relname IN ('employee','credential','challenge','receipt','audit')) AS tables
 FROM pg_roles r WHERE r.rolname=current_user`)).rows[0]
 require(row?.unsafe===false&&row.tables===5)
}
async function lockEmployee(sql:SqlExecutor,session:VerifiedSession,phone:VerifiedPhone){
 require(session.activeOrganizationId===phone.organizationId&&phone.active)
 const row=(await sql.query<{id:string;session_id:string;subject:string;active:boolean}>(`SELECT id,session_id,subject,active FROM qa_passkey.employee
 WHERE organization_id=$1 AND site_id=$2 AND id=$3 FOR UPDATE`,[phone.organizationId,phone.siteId,phone.employeeId])).rows[0]
 require(row?.active&&row.subject===session.subject&&row.session_id===phone.sessionId)
}
function credential(row:Registry,phone:VerifiedPhone):StoredCredential{
 require(/^(0|[1-9]\d{0,9})$/.test(row.counter)&&Number(row.counter)<=0xffffffff&&/^(?:[a-f0-9]{2}){1,1024}$/.test(row.public_key_hex))
 return {scope:{organizationId:phone.organizationId,siteId:phone.siteId,employeeId:phone.employeeId},origin:row.origin,rpId:row.rp_id,userHandle:row.user_handle,
 credential:{id:row.credential_id,publicKey:Uint8Array.from(Buffer.from(row.public_key_hex,'hex')),counter:Number(row.counter)},publicKeyRef:row.public_key_ref,
 deviceType:row.device_type,backedUp:row.backed_up,active:row.active}
}
/** Trusted synthetic authority inputs only. Employee -> credential -> challenge lock order.
 * No mutation on replay: recover receipt independently with authorized owner session.
 */
export async function consumeQaPasskey(pool:TenantPool,input:QaAtomicInput,clock:()=>Date){
 return withTenantTransaction(pool,input.session,(sql,deadline)=>consumeQaPasskeyInTransaction(sql,deadline,input,clock),clock)
}
/** Test-only bridge: caller must acquire the actual attendance employee lock
 * BEFORE this QA credential aggregate. The optional mark callback must use
 * the supplied transaction and must not start a nested transaction.
 */
type IntegratedMark={expectedSequence:number;append:(digest:string)=>Promise<{id:string;sequence:number;receivedAt:string}>}
export async function consumeQaPasskeyInTransaction(sql:SqlExecutor,deadline:(deadline:string)=>void,input:QaAtomicInput,clock:()=>Date,recordIntegratedMark?:IntegratedMark){
 const {session,phone,terminal,action,requestKey,confirmed,challengeId,assertion}=input
  await assertQaRole(sql)
  await lockEmployee(sql,session,phone)
  const org=phone.organizationId,site=phone.siteId,employee=phone.employeeId
  const row=(await sql.query<Registry>(`SELECT credential_id,public_key_hex,public_key_ref,origin,rp_id,user_handle,counter::text,device_type,backed_up,active FROM qa_passkey.credential
   WHERE organization_id=$1 AND site_id=$2 AND employee_id=$3 AND active FOR UPDATE`,[org,site,employee])).rows[0]
  require(row?.active)
  const stored=credential(row,phone)
  const c=(await sql.query<{record:Challenge;state:string;expected_attendance_sequence:number|null}>(`SELECT record,state,expected_attendance_sequence FROM qa_passkey.challenge
   WHERE organization_id=$1 AND site_id=$2 AND employee_id=$3 AND credential_id=$4 AND id=$5 FOR UPDATE`,[org,site,employee,row.credential_id,challengeId])).rows[0]
  require(c?.state==='pending'&&c.record.id===challengeId&&c.record.state==='pending'&&c.record.origin===stored.origin&&c.record.rpId===stored.rpId)
  // The immutable issuance sequence is read from the locked QA challenge.
  // Integrated callers hold the actual employee lock while supplying the
  // current sequence. A stale proof stays unusable even if progression later
  // returns to the same logical state before challenge expiry.
  if(recordIntegratedMark){
   if(!Number.isSafeInteger(recordIntegratedMark.expectedSequence)||c.expected_attendance_sequence!==recordIntegratedMark.expectedSequence)throw Error('Synthetic attendance revision changed')
  }else require(c.expected_attendance_sequence===null)
  let authenticated:Awaited<ReturnType<typeof verifyTerminalAuthentication>>=null
  const checked=await verifyAndConsumeChallenge({record:c.record,terminal,phone,credential:{organizationId:org,employeeId:employee,credentialId:row.credential_id,active:true},
   action,requestKey,confirmed,assertion,now:()=>clock().getTime(),verifier:{verify:async(a,e)=>{authenticated=await verifyTerminalAuthentication(a,e,stored);return authenticated?.proof??null}}})
  const verified=authenticated as Awaited<ReturnType<typeof verifyTerminalAuthentication>>
  require(verified!==null)
  deadline(new Date(checked.commitDeadline).toISOString())
  const digest=requestDigest(phone,{challengeId,requestKey,terminalId:terminal.terminalId,credentialId:row.credential_id,action})
  let mark:{id:string;sequence:number;receivedAt:string}
  if(recordIntegratedMark)mark=await recordIntegratedMark.append(digest)
  else{
   const previous=(await sql.query<{sequence:number;action:MarkAction}>(`SELECT sequence,action FROM qa_passkey.receipt WHERE organization_id=$1 AND employee_id=$2 ORDER BY sequence DESC LIMIT 1`,[org,employee])).rows[0]
   require(allowedMark(previous?.action??null,action))
   mark={id:randomUUID(),sequence:(previous?.sequence??0)+1,receivedAt:clock().toISOString()}
  }
  const inserted=(await sql.query<Receipt>(`INSERT INTO qa_passkey.receipt(organization_id,site_id,employee_id,id,challenge_id,request_key,request_digest,action,sequence,received_at)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING ${fields}`,[org,site,employee,mark.id,challengeId,requestKey,digest,action,mark.sequence,mark.receivedAt])).rows[0]
  require(inserted)
  const update=(await sql.query<{credential_id:string}>(`UPDATE qa_passkey.credential SET counter=$1,backed_up=$2
   WHERE organization_id=$3 AND site_id=$4 AND employee_id=$5 AND credential_id=$6 AND active AND counter=$7::bigint RETURNING credential_id`,
   [verified.newCounter,verified.backedUp,org,site,employee,row.credential_id,row.counter])).rows
  require(update.length===1)
  const consumed=(await sql.query<{id:string}>(`UPDATE qa_passkey.challenge SET state='consumed',record=$1::jsonb
   WHERE organization_id=$2 AND site_id=$3 AND employee_id=$4 AND id=$5 AND state='pending' RETURNING id`,[JSON.stringify(checked.consumed),org,site,employee,challengeId])).rows
  require(consumed.length===1)
  await sql.query(`INSERT INTO qa_passkey.audit(organization_id,site_id,id,employee_id,event,receipt_id) VALUES($1,$2,$3,$4,'mark',$5)`,[org,site,randomUUID(),employee,inserted.id])
  return inserted
}
export async function recoverQaReceipt(pool:TenantPool,session:VerifiedSession,phone:VerifiedPhone,identity:ReceiptIdentity,clock:()=>Date){
 return withTenantTransaction(pool,session,async(sql,deadline)=>{
  await assertQaRole(sql)
  await lockEmployee(sql,session,phone)
  deadline(new Date(phone.expiresAt).toISOString())
  const row=(await sql.query<Receipt&{request_digest:string}>(`SELECT ${fields},request_digest FROM qa_passkey.receipt WHERE organization_id=$1 AND site_id=$2 AND employee_id=$3 AND request_key=$4`,[phone.organizationId,phone.siteId,phone.employeeId,identity.requestKey])).rows[0]
  require(row&&row.request_digest===requestDigest(phone,identity));const {request_digest,...receipt}=row;return receipt
 },clock)
}
/** Synthetic HR-only revocation boundary: same locks as mark. No actual HR authority. */
export async function revokeQaCredential(pool:TenantPool,session:VerifiedSession,phone:VerifiedPhone,clock:()=>Date){
 require(session.subject==='qa-hr'&&session.activeOrganizationId===phone.organizationId)
 return withTenantTransaction(pool,session,async(sql)=>{
  await assertQaRole(sql)
  const employee=(await sql.query<{id:string}>(`SELECT id FROM qa_passkey.employee WHERE organization_id=$1 AND site_id=$2 AND id=$3 FOR UPDATE`,[phone.organizationId,phone.siteId,phone.employeeId])).rows[0]
  require(employee)
  const row=(await sql.query<{credential_id:string}>(`UPDATE qa_passkey.credential SET active=false WHERE organization_id=$1 AND site_id=$2 AND employee_id=$3 AND active RETURNING credential_id`,[phone.organizationId,phone.siteId,phone.employeeId])).rows
  require(row.length===1)
  await sql.query(`INSERT INTO qa_passkey.audit(organization_id,site_id,id,employee_id,event,receipt_id) VALUES($1,$2,$3,$4,'revocation',NULL)`,[phone.organizationId,phone.siteId,randomUUID(),phone.employeeId])
 },clock)
}
