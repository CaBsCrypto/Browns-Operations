// Unrouted, synthetic QA only. Uses actual migrated attendance domain but
// requires explicitly extended source constraint in a disposable test DB.
// No API/router changes, no real session, terminal or user authority.
import {coreRepository} from '../src/lib/server/core-api'
import {resolveAuthorizedContext,type VerifiedSession} from '../src/lib/server/session-context'
import type {VerifiedPhone} from '../src/lib/server/terminal-passkey-contract'
import {withTenantTransaction,type TenantPool,type SqlExecutor} from '../src/lib/server/tenant-transaction'
import {appendAttendanceInTransaction} from '../src/lib/server/people-attendance'
import {consumeQaPasskeyInTransaction,type QaAtomicInput} from './terminal-atomic-poc'
function demand(x:unknown):asserts x{if(!x)throw Error('Synthetic attendance integration rejected')}
/** Shared test-only issuance/consumption boundary. Both callers hold the actual
 * attendance employee lock before observing its monotonically increasing sequence.
 */
export async function lockIntegratedQaScope(sql:SqlExecutor,deadline:(value:string)=>void,session:VerifiedSession,phone:VerifiedPhone,clock:()=>Date){
 const request=new Request('https://synthetic-attendance.invalid/internal')
 const authorization=await resolveAuthorizedContext(request,{action:'attendance:self',siteId:phone.siteId,targetSubject:session.subject},{sessions:{readVerifiedSession:async()=>session},repository:coreRepository(sql),now:clock})
 demand(authorization.ok&&authorization.context.organizationId===phone.organizationId)
 const ctx=authorization.context
 if(ctx.membershipExpiresAt)deadline(ctx.membershipExpiresAt)
 const employee=(await sql.query<{id:string}>(`SELECT id FROM operations_core.employee
  WHERE organization_id=$1 AND site_id=$2 AND membership_id=$3 AND active FOR UPDATE`,[ctx.organizationId,phone.siteId,ctx.membershipId])).rows[0]
 demand(employee?.id===phone.employeeId)
 const previous=(await sql.query<{sequence:number}>(`SELECT sequence FROM operations_core.attendance_event
  WHERE organization_id=$1 AND employee_id=$2 ORDER BY sequence DESC LIMIT 1`,[ctx.organizationId,employee.id])).rows[0]
 const sequence=previous?.sequence??0
 demand(Number.isSafeInteger(sequence)&&sequence>=0)
 return {ctx,sequence}
}
export async function consumeIntegratedQaPasskey(pool:TenantPool,input:QaAtomicInput,clock:()=>Date){
 const {session,phone,terminal,requestKey,action}=input
 return withTenantTransaction(pool,session,async(sql,deadline)=>{
  // Actual employee lock is first, before QA credential/challenge.
  const {ctx,sequence}=await lockIntegratedQaScope(sql,deadline,session,phone,clock)
  const mark=await consumeQaPasskeyInTransaction(sql,deadline,input,clock,{expectedSequence:sequence,append:async digest=>{
   const result=await appendAttendanceInTransaction(sql,ctx,{siteId:phone.siteId,action,claimed:null,requestKey,digest,
    provenance:{source:'terminal_passkey',terminalId:terminal.terminalId,employeeId:phone.employeeId}},clock)
   // Any prior receipt must be recovered (not consumed again).
   demand(!result.replay)
   return {id:result.receipt.id,sequence:result.receipt.sequence,receivedAt:result.receipt.receivedAt}
  }})
  return mark
 },clock)
}
