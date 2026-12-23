import { resolveAuthorizedContext, type AuthorizationRepository, type AuthorizedSessionContext, type RouteIntent, type SessionAuthority } from './session-context'
import { TenantTransactionError, withTenantTransaction, type SqlExecutor, type TenantPool } from './tenant-transaction'

type ErrorStatus = 400|401|403|404|405|409|413|415|503
const errorCodes:Record<ErrorStatus,string>={
  400:'INVALID_REQUEST',401:'UNAUTHENTICATED',403:'FORBIDDEN',404:'NOT_FOUND',
  405:'METHOD_NOT_ALLOWED',409:'CONFLICT',413:'PAYLOAD_TOO_LARGE',415:'UNSUPPORTED_MEDIA_TYPE',503:'SERVICE_UNAVAILABLE',
}
export class ApiFault extends Error {
  constructor(readonly status:ErrorStatus){super(errorCodes[status])}
}
const headers = {'cache-control':'no-store','content-type':'application/json; charset=utf-8'}
export function apiError(status:ErrorStatus):Response {
  return new Response(JSON.stringify({error:{code:errorCodes[status]}}),{status,headers})
}
export function apiSuccess(data:unknown,status=200):Response {
  return new Response(JSON.stringify({data}),{status,headers})
}
export function validId(value:string):boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value)
}
export function parseContextQuery(request:Request): {requestedOrganizationId?:string;siteId?:string} {
  const params=new URL(request.url).searchParams
  const allowed=['organizationId','siteId']
  for(const key of params.keys()){
    if(!allowed.includes(key)||params.getAll(key).length!==1)throw new ApiFault(400)
  }
  const result:{requestedOrganizationId?:string;siteId?:string}={}
  for(const key of allowed){
    const value=params.get(key)
    if(value!==null){
      if(!validId(value))throw new ApiFault(400)
      if(key==='organizationId')result.requestedOrganizationId=value
      else result.siteId=value
    }
  }
  return result
}

// Read only bounded JSON object input; content-length is an early check,
// not trusted as the real byte count. Individual domain handlers validate
// their own key allowlist, types and length further.
export async function readJsonObject(request:Request,maxBytes=16_384):Promise<Record<string,unknown>>{
  if(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')throw new ApiFault(415)
  const stated=request.headers.get('content-length')
  if(stated!==null&&(!/^\d+$/.test(stated)||Number(stated)>maxBytes))throw new ApiFault(413)
  if(!request.body)throw new ApiFault(400)
  const reader=request.body.getReader()
  try{
    const chunks:Uint8Array[]=[]
    let count=0
    for(;;){
      const result=await reader.read()
      if(result.done)break
      count+=result.value.byteLength
      if(count>maxBytes){await reader.cancel().catch(()=>{});throw new ApiFault(413)}
      chunks.push(result.value)
    }
    const bytes=new Uint8Array(count);let offset=0
    for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength}
    const input:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
    if(!input||typeof input!=='object'||Array.isArray(input))throw new ApiFault(400)
    return input as Record<string,unknown>
  }catch(error){if(error instanceof ApiFault)throw error;throw new ApiFault(400)}
  finally{reader.releaseLock()}
}

type MemberRow={id:string;organization_id:string;subject:string;role:string;active:boolean;organization_wide:boolean;expires_at:Date|string|null;permitted_site_ids:string[]}
export function coreRepository(sql:SqlExecutor):AuthorizationRepository {
  return {
    async loadOrganization(id){
      const {rows}=await sql.query<{id:string;active:boolean}>('SELECT id,active FROM operations_core.organization WHERE id=$1 FOR SHARE',[id])
      return rows[0]??null
    },
    async loadMembership(org,subject){
      const {rows}=await sql.query<MemberRow>(`SELECT m.id,m.organization_id,m.subject,m.role,m.active,m.organization_wide,m.expires_at,
      ARRAY(SELECT ms.site_id FROM operations_core.membership_site ms WHERE ms.organization_id=m.organization_id AND ms.membership_id=m.id) AS permitted_site_ids
      FROM operations_core.membership m WHERE m.organization_id=$1 AND m.subject=$2 FOR SHARE`,[org,subject])
      const m=rows[0];if(!m)return null
      return {id:m.id,organizationId:m.organization_id,subject:m.subject,role:m.role,active:m.active,
        organizationWide:m.organization_wide,expiresAt:m.expires_at instanceof Date?m.expires_at.toISOString():m.expires_at,
        permittedSiteIds:m.permitted_site_ids}
    },
    async loadSite(org,id){
      const {rows}=await sql.query<{id:string;organization_id:string;active:boolean}>('SELECT id,organization_id,active FROM operations_core.site WHERE organization_id=$1 AND id=$2 FOR SHARE',[org,id])
      const s=rows[0];return s?{id:s.id,organizationId:s.organization_id,active:s.active}:null
    },
  }
}

export type ApiDependencies={sessions:SessionAuthority;pool:TenantPool;now?:()=>Date}
// The same internal verified session determines transaction, current role and
// resource scope. Callers supply route intent from server code only. Failures
// throw inside the transaction, so failed authorization/mutations roll back.
export async function authorizedApi<T>(
  request:Request,intent:RouteIntent,deps:ApiDependencies,
  operation:(sql:SqlExecutor,ctx:AuthorizedSessionContext)=>Promise<T>,
):Promise<T>{
  const session=await deps.sessions.readVerifiedSession(request)
  if(!session)throw new ApiFault(401)
  if(intent.requestedOrganizationId!==undefined&&intent.requestedOrganizationId!==session.activeOrganizationId)throw new ApiFault(403)
  try{
    return await withTenantTransaction(deps.pool,session,async (sql,constrainAuthorizationDeadline)=>{
      const repository=coreRepository(sql)
      const result=await resolveAuthorizedContext(request,intent,{sessions:{readVerifiedSession:async()=>session},repository,now:deps.now})
      if(!result.ok)throw new ApiFault(result.status===403&&intent.siteId!==undefined?404:result.status)
      if(result.context.membershipExpiresAt!==undefined)constrainAuthorizationDeadline(result.context.membershipExpiresAt)
      return operation(sql,result.context)
    },deps.now)
  } catch(error) {
    if(error instanceof TenantTransactionError){
      if(error.code==='INVALID_SESSION')throw new ApiFault(401)
      if(error.code==='AUTHORIZATION_EXPIRED')throw new ApiFault(intent.siteId!==undefined?404:403)
    }
    throw error
  }
}

export function mapApiError(error:unknown):Response{
  if(error instanceof ApiFault)return apiError(error.status)
  // Raw SQL/driver/auth errors are intentionally never disclosed.
  return apiError(503)
}
export function createContextHandler(deps:ApiDependencies){
  return async(request:Request):Promise<Response>=>{
    if(request.method!=='GET')return apiError(405)
    try{
      const selector=parseContextQuery(request)
      const result=await authorizedApi(request,{action:'organization:read',...selector},deps,
        async(_sql,ctx)=>({organizationId:ctx.organizationId,siteId:ctx.siteId??null,memberId:ctx.membershipId}))
      return apiSuccess(result)
    }catch(error){return mapApiError(error)}
  }
}
