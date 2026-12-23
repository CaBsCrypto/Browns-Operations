// Unrouted, synthetic QA only. Uses actual migrated attendance domain but
// requires explicitly extended source constraint in a disposable test DB.
// No API/router changes, no real session, terminal or user authority.
import {coreRepository} from '../src/lib/server/core-api'
import {resolveAuthorizedContext} from '../src/lib/server/session-context'
import {withTenantTransaction,type TenantPool} from '../src/lib/server/tenant-transaction'
import {appendAttendanceInTransaction} from '../src/lib/server/people-attendance'
import {consumeQaPasskeyInTransaction,type QaAtomicInput} from './terminal-atomic-poc'
function demand(x:unknown):asserts x{if(!x)throw Error('Synthetic attendance integration rejected')}
export async function consumeIntegratedQaPasskey(pool:TenantPool,input:QaAtomicInput,clock:()=>Date){
 const {session,phone,terminal,requestKey,action}=input
 return withTenantTransaction(pool,session,async(sql,deadline)=>{
  const request=new Request('https://synthetic-attendance.invalid/internal')
  const authorization=await resolveAuthorizedContext(request,{action:'attendance:self',siteId:phone.siteId,targetSubject:session.subject},{sessions:{readVerifiedSession:async()=>session},repository:coreRepository(sql),now:clock})
  demand(authorization.ok&&authorization.context.organizationId===phone.organizationId)
  const ctx=authorization.context
  if(ctx.membershipExpiresAt)deadline(ctx.membershipExpiresAt)
  // Actual attendance employee is locked first, same row/lock order as the
  // existing code/QR/session domain. QA lock + credential + challenge follow.
  const employee=(await sql.query<{id:string}>(`SELECT id FROM operations_core.employee
   WHERE organization_id=$1 AND site_id=$2 AND membership_id=$3 AND active FOR UPDATE`,[ctx.organizationId,phone.siteId,ctx.membershipId])).rows[0]
  demand(employee?.id===phone.employeeId)
  const mark=await consumeQaPasskeyInTransaction(sql,deadline,input,clock,async digest=>{
   const result=await appendAttendanceInTransaction(sql,ctx,{siteId:phone.siteId,action,claimed:null,requestKey,digest,
    provenance:{source:'terminal_passkey',terminalId:terminal.terminalId,employeeId:phone.employeeId}},clock)
   // Any prior receipt must be recovered (not consumed again).
   demand(!result.replay)
   return {id:result.receipt.id,sequence:result.receipt.sequence,receivedAt:result.receipt.receivedAt}
  })
  return mark
 },clock)
}
