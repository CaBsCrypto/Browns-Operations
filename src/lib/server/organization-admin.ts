import { randomUUID } from 'node:crypto'
import { ApiFault, apiError, apiSuccess, authorizedApi, mapApiError, readJsonObject, validId, type ApiDependencies } from './core-api'
import { TenantTransactionError, withTenantTransaction, type SqlExecutor } from './tenant-transaction'
import type { VerifiedSession } from './session-context'
import type { Action } from '../core/authorization'

// Creation of an organization is NOT an existing-tenant role grant. A
// trusted onboarding authority authorizes a specific preassigned tenant and
// subject independently of request fields and existing company memberships.
export interface ProvisioningAuthority {
  allowsInitialOrganization(session:VerifiedSession):Promise<boolean>
}
export type OrganizationAdminDependencies=ApiDependencies&{
  provisioning:ProvisioningAuthority
  allowedOrigin:string
}
function requireOrigin(request:Request,allowedOrigin:string){
  let origin:string
  try{origin=new URL(allowedOrigin).origin}catch{throw new ApiFault(503)}
  if(!origin.startsWith('https://')||request.headers.get('origin')!==origin||request.headers.get('sec-fetch-site')==='cross-site')throw new ApiFault(403)
}
function exactKeys(input:Record<string,unknown>,required:readonly string[]){
  const keys=Object.keys(input)
  if(keys.length!==required.length||keys.some(k=>!required.includes(k)))throw new ApiFault(400)
}
function textName(value:unknown):string{
  if(typeof value!=='string'||!value.trim()||value.trim().length>120||/[\u0000-\u001f\u007f]/.test(value))throw new ApiFault(400)
  return value.trim()
}
function timeZone(value:unknown):string{
  if(typeof value!=='string'||value.length>80)throw new ApiFault(400)
  try{return new Intl.DateTimeFormat('en',{timeZone:value}).resolvedOptions().timeZone}catch{throw new ApiFault(400)}
}
async function audit(sql:SqlExecutor,actor:string,org:string,action:Action,type:string,id:string){
  await sql.query(`INSERT INTO operations_core.audit_event(organization_id,id,actor_subject,action,resource_type,resource_id,outcome,occurred_at,correlation_id)
   VALUES($1,$2,$3,$4,$5,$6,'allowed',now(),$7)`,
  [org,randomUUID(),actor,action,type,id,randomUUID()])
}
type OrgRow={id:string;name:string;active:boolean}
type SiteRow={id:string;name:string;timezone:string;active:boolean}
function uniqueConflict(error:unknown):boolean{
  return !!error&&typeof error==='object'&&'code'in error&&error.code==='23505'
}
export function createOrganizationAdminHandlers(deps:OrganizationAdminDependencies){
  const fail=(error:unknown)=>uniqueConflict(error)?apiError(409):error instanceof TenantTransactionError&&error.code==='INVALID_SESSION'?apiError(401):mapApiError(error)
  return {
    async provision(request:Request):Promise<Response>{
      if(request.method!=='POST')return apiError(405)
      try{
        requireOrigin(request,deps.allowedOrigin)
        const input=await readJsonObject(request)
        exactKeys(input,['name','siteName','timezone'])
        const name=textName(input.name),siteName=textName(input.siteName),timezone=timeZone(input.timezone)
        const session=await deps.sessions.readVerifiedSession(request)
        if(!session)throw new ApiFault(401)
        // Provisioning authority may only bless a tenant already bound to this
        // verified session. The action is never selected by caller input.
        if(!await deps.provisioning.allowsInitialOrganization(session))throw new ApiFault(403)
        const data=await withTenantTransaction(deps.pool,session,async sql=>{
          const org=session.activeOrganizationId
          const {rows}=await sql.query<OrgRow>('INSERT INTO operations_core.organization(id,name) VALUES($1,$2) RETURNING id,name,active',[org,name])
          const ownerId=randomUUID(),siteId=randomUUID()
          await sql.query("INSERT INTO operations_core.membership(organization_id,id,subject,role,organization_wide) VALUES($1,$2,$3,'owner',true)",[org,ownerId,session.subject])
          await sql.query('INSERT INTO operations_core.site(organization_id,id,name,timezone) VALUES($1,$2,$3,$4)',[org,siteId,siteName,timezone])
          await audit(sql,session.subject,org,'organization:configure','organization',org)
          return {organization:rows[0],initialSiteId:siteId}
        },deps.now)
        return apiSuccess(data,201)
      }catch(error){return fail(error)}
    },
    async organization(request:Request):Promise<Response>{
      if(request.method!=='GET'&&request.method!=='PATCH')return apiError(405)
      try{
        if(new URL(request.url).search)throw new ApiFault(400)
        const intent={action:'organization:configure'} as const
        if(request.method==='GET'){
          const data=await authorizedApi(request,intent,deps,async(sql,ctx)=>{
            const org=(await sql.query<OrgRow>('SELECT id,name,active FROM operations_core.organization WHERE id=$1',[ctx.organizationId])).rows[0]
            const sites=(await sql.query<SiteRow>('SELECT id,name,timezone,active FROM operations_core.site WHERE organization_id=$1 ORDER BY id LIMIT 100',[ctx.organizationId])).rows
            return {organization:org,sites}
          })
          return apiSuccess(data)
        }
        requireOrigin(request,deps.allowedOrigin)
        const input=await readJsonObject(request)
        exactKeys(input,['name']);const name=textName(input.name)
        return apiSuccess(await authorizedApi(request,intent,deps,async(sql,ctx)=>{
          const res=await sql.query<OrgRow>('UPDATE operations_core.organization SET name=$1 WHERE id=$2 RETURNING id,name,active',[name,ctx.organizationId])
          await audit(sql,ctx.subject,ctx.organizationId,intent.action,'organization',ctx.organizationId)
          return res.rows[0]
        }))
      }catch(error){return fail(error)}
    },
    async sites(request:Request):Promise<Response>{
      if(request.method!=='POST'&&request.method!=='PATCH')return apiError(405)
      try{
        requireOrigin(request,deps.allowedOrigin)
        const params=new URL(request.url).searchParams
        const isCreate=request.method==='POST'
        const id=params.get('id')
        if(isCreate?params.size!==0:params.size!==1||id===null||!validId(id))throw new ApiFault(400)
        const input=await readJsonObject(request)
        exactKeys(input,isCreate?['name','timezone']:['name','timezone','active'])
        const name=textName(input.name),timezone=timeZone(input.timezone)
        if(!isCreate&&typeof input.active!=='boolean')throw new ApiFault(400)
        const intent={action:'sites:manage'} as const
        const data=await authorizedApi(request,intent,deps,async(sql,ctx)=>{
          const siteId=isCreate?randomUUID():id!
          const result=isCreate
            ?await sql.query<SiteRow>('INSERT INTO operations_core.site(organization_id,id,name,timezone) VALUES($1,$2,$3,$4) RETURNING id,name,timezone,active',[ctx.organizationId,siteId,name,timezone])
            :await sql.query<SiteRow>('UPDATE operations_core.site SET name=$1,timezone=$2,active=$3 WHERE organization_id=$4 AND id=$5 RETURNING id,name,timezone,active',[name,timezone,input.active,ctx.organizationId,siteId])
          if(result.rows.length!==1)throw new ApiFault(404)
          await audit(sql,ctx.subject,ctx.organizationId,intent.action,'site',siteId)
          return result.rows[0]
        })
        return apiSuccess(data,isCreate?201:200)
      }catch(error){return fail(error)}
    },
  }
}
