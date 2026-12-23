import {randomUUID} from 'node:crypto'
import {ApiFault,apiError,apiSuccess,authorizedApi,mapApiError,readJsonObject,validId,type ApiDependencies} from './core-api'
import type {SqlExecutor} from './tenant-transaction'
export const ALTERNATIVES=['qr','code'] as const
// Lab policy version only, not a legally approved consent notice.
export const LAB_CONSENT_VERSION='lab-v1'
export type ConsentRow={id:string;sequence:number;policy_version:string;decision:'granted'|'revoked';occurred_at:Date|string;expires_at:Date|string|null}
export function currentConsent(row:ConsentRow|null,now:Date):'not_granted'|'granted'|'revoked'|'expired'{
 if(!row)return 'not_granted'
 if(row.decision==='revoked')return 'revoked'
 return row.policy_version===LAB_CONSENT_VERSION&&row.expires_at&&Number.isFinite(now.getTime())&&new Date(row.expires_at).getTime()>now.getTime()?'granted':'expired'
}
const cols='id,sequence,policy_version,decision,occurred_at,expires_at'
export async function readSelectedConsent(sql:SqlExecutor,org:string,employeeId:string,siteId:string):Promise<ConsentRow|null>{
 return (await sql.query<ConsentRow>(`SELECT ${cols} FROM operations_core.verification_consent_event
 WHERE organization_id=$1 AND employee_id=$2 AND site_id=$3 AND purpose='attendance_verification' ORDER BY sequence DESC LIMIT 1`,[org,employeeId,siteId])).rows[0]??null
}
function origin(r:Request,configured:string){
 let expected:string;try{expected=new URL(configured).origin}catch{throw new ApiFault(503)}
 if(!expected.startsWith('https://')||r.headers.get('origin')!==expected||r.headers.get('sec-fetch-site')==='cross-site')throw new ApiFault(403)
}
type Deps=ApiDependencies&{allowedOrigin:string}
export function createConsentHandler(deps:Deps){
 return async(request:Request):Promise<Response>=>{
  if(!['GET','POST'].includes(request.method))return apiError(405)
  try{
   const q=new URL(request.url).searchParams,siteId=q.get('siteId')
   if(q.size!==1||!siteId||!validId(siteId))throw new ApiFault(400)
   const clock=deps.now??(()=>new Date())
   const post=request.method==='POST'
   if(post)origin(request,deps.allowedOrigin)
   const input=post?await readJsonObject(request):null
   if(input&&(Object.keys(input).length!==3||Object.keys(input).some(k=>!['decision','policyVersion','confirmed'].includes(k))||
    (input.decision!=='granted'&&input.decision!=='revoked')||input.policyVersion!==LAB_CONSENT_VERSION||input.confirmed!==true))throw new ApiFault(400)
   const session=await deps.sessions.readVerifiedSession(request)
   if(!session)throw new ApiFault(401)
   const result=await authorizedApi(request,{action:'attendance:self',siteId,targetSubject:session.subject},{...deps,sessions:{readVerifiedSession:async()=>session}},async(sql,ctx)=>{
    const employee=(await sql.query<{id:string;active:boolean}>('SELECT id,active FROM operations_core.employee WHERE organization_id=$1 AND site_id=$2 AND membership_id=$3'+(post?' FOR UPDATE':''),[ctx.organizationId,siteId,ctx.membershipId])).rows[0]
    if(!employee)throw new ApiFault(404)
    const current=await readSelectedConsent(sql,ctx.organizationId,employee.id,siteId)
    const now=clock()
    if(!input)return {status:currentConsent(current,now),policyVersion:LAB_CONSENT_VERSION,alternatives:ALTERNATIVES,consentId:current?.id??null}
    const decision=input.decision
    if(decision==='granted'&&!employee.active)throw new ApiFault(403)
    // Revoke is always an explicit withdrawal; no admin impersonation.
    // Lab expiry is a conservative application setting, not legal guidance.
    const expiry=decision==='granted'?new Date(now.getTime()+30*86400_000).toISOString():null
    const id=randomUUID()
    const saved=(await sql.query<ConsentRow>(`INSERT INTO operations_core.verification_consent_event(organization_id,id,employee_id,site_id,sequence,purpose,policy_version,decision,actor_subject,occurred_at,expires_at)
    VALUES($1,$2,$3,$4,$5,'attendance_verification',$6,$7,$8,$9,$10) RETURNING ${cols}`,[ctx.organizationId,id,employee.id,siteId,(current?.sequence??0)+1,LAB_CONSENT_VERSION,decision,ctx.subject,now.toISOString(),expiry])).rows[0]
    await sql.query(`INSERT INTO operations_core.audit_event(organization_id,id,actor_subject,action,resource_type,resource_id,outcome,occurred_at,correlation_id)
    VALUES($1,$2,$3,'attendance:self','verification_consent',$4,'allowed',now(),$5)`,[ctx.organizationId,randomUUID(),ctx.subject,id,randomUUID()])
    return {status:currentConsent(saved,now),policyVersion:LAB_CONSENT_VERSION,alternatives:ALTERNATIVES,consentId:id}
   })
   return apiSuccess(result,post?201:200)
  }catch(error){return mapApiError(error)}
 }
}
