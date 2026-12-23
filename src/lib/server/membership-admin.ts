import {randomUUID} from 'node:crypto'
import {ROLES,type Role} from '../core/authorization'
import {ApiFault,apiError,apiSuccess,authorizedApi,mapApiError,readJsonObject,validId,type ApiDependencies} from './core-api'
import {withTenantTransaction,TenantTransactionError,type SqlExecutor} from './tenant-transaction'
export interface InviteDirectory {
  // Trusted, already verified provider identity lookup. No automatic outreach.
  resolveSubject(ref:string):Promise<string|null>
}
export type MemberDependencies=ApiDependencies&{directory:InviteDirectory;allowedOrigin:string}
type Grant={role:Role;organizationWide:boolean;siteIds:string[];expiresAt:string|null}
type Row={id:string;subject:string;role:Role;active:boolean;organization_wide:boolean;expires_at:Date|string|null}
function requireOrigin(r:Request,configured:string){
  let expected:string;try{expected=new URL(configured).origin}catch{throw new ApiFault(503)}
  if(!expected.startsWith('https://')||r.headers.get('origin')!==expected||r.headers.get('sec-fetch-site')==='cross-site')throw new ApiFault(403)
}
function keys(input:Record<string,unknown>,expected:string[]){
  if(Object.keys(input).length!==expected.length||Object.keys(input).some(k=>!expected.includes(k)))throw new ApiFault(400)
}
function grant(input:Record<string,unknown>,now:Date):Grant {
  const {role,organizationWide,siteIds,expiresAt}=input
  if(typeof role!=='string'||!ROLES.includes(role as Role)||role==='owner'||typeof organizationWide!=='boolean'||
     !Array.isArray(siteIds)||siteIds.length>50||siteIds.some(x=>typeof x!=='string'||!validId(x))||
     new Set(siteIds).size!==siteIds.length||(organizationWide&&siteIds.length>0)||(!organizationWide&&siteIds.length===0))throw new ApiFault(400)
  if(expiresAt!==null&&(typeof expiresAt!=='string'||!Number.isFinite(Date.parse(expiresAt))||Date.parse(expiresAt)<=now.getTime()))throw new ApiFault(400)
  if((role==='support'&&expiresAt===null)||(role==='admin'&&!organizationWide))throw new ApiFault(400)
  return {role:role as Role,organizationWide,siteIds,expiresAt:expiresAt===null?null:new Date(expiresAt as string).toISOString()}
}
async function audit(sql:SqlExecutor,org:string,actor:string,id:string){
  await sql.query(`INSERT INTO operations_core.audit_event(organization_id,id,actor_subject,action,resource_type,resource_id,outcome,occurred_at,correlation_id)
  VALUES($1,$2,$3,'members:manage','membership',$4,'allowed',now(),$5)`,[org,randomUUID(),actor,id,randomUUID()])
}
async function actorRole(sql:SqlExecutor,org:string,memberId:string){
  const res=await sql.query<{role:Role}>('SELECT role FROM operations_core.membership WHERE organization_id=$1 AND id=$2',[org,memberId])
  if(!res.rows[0]||!['owner','admin'].includes(res.rows[0].role))throw new ApiFault(403)
  return res.rows[0].role
}
function canManage(actor:Role,target:Role){
  if(target==='owner'||(target==='admin'&&actor!=='owner'))throw new ApiFault(403)
}
async function assignments(sql:SqlExecutor,org:string,id:string,sites:string[]){
  if(sites.length){
    const found=await sql.query<{id:string}>('SELECT id FROM operations_core.site WHERE organization_id=$1 AND active AND id=ANY($2::text[]) FOR SHARE',[org,sites])
    if(found.rows.length!==sites.length)throw new ApiFault(404)
  }
  await sql.query('DELETE FROM operations_core.membership_site WHERE organization_id=$1 AND membership_id=$2',[org,id])
  for(const siteId of sites)await sql.query('INSERT INTO operations_core.membership_site(organization_id,membership_id,site_id) VALUES($1,$2,$3)',[org,id,siteId])
}
function fault(error:unknown){
  if(error instanceof TenantTransactionError&&error.code==='INVALID_SESSION')return apiError(401)
  if(error&&typeof error==='object'&&'code'in error&&error.code==='23505')return apiError(409)
  return mapApiError(error)
}
function safe(row:Row){return {id:row.id,role:row.role,active:row.active,organizationWide:row.organization_wide,expiresAt:row.expires_at}}
export function createMemberHandlers(deps:MemberDependencies){
  const clock=deps.now??(()=>new Date())
  return {
    async invite(request:Request):Promise<Response>{
      if(request.method!=='POST')return apiError(405)
      try{
        requireOrigin(request,deps.allowedOrigin)
        const input=await readJsonObject(request)
        keys(input,['inviteeRef','role','organizationWide','siteIds','expiresAt'])
        if(typeof input.inviteeRef!=='string'||!validId(input.inviteeRef))throw new ApiFault(400)
        const g=grant(input,clock()),ref=input.inviteeRef
        const data=await authorizedApi(request,{action:'members:manage'},deps,async(sql,ctx)=>{
          const role=await actorRole(sql,ctx.organizationId,ctx.membershipId)
          canManage(role,g.role)
          const subject=await deps.directory.resolveSubject(ref)
          if(typeof subject!=='string'||!subject.trim()||subject.length>256)throw new ApiFault(404)
          if(subject===ctx.subject)throw new ApiFault(403)
          const id=randomUUID(),invitationId=randomUUID()
          const result=await sql.query<Row>(`INSERT INTO operations_core.membership(organization_id,id,subject,role,active,organization_wide,expires_at)
          VALUES($1,$2,$3,$4,false,$5,$6) RETURNING id,subject,role,active,organization_wide,expires_at`,
          [ctx.organizationId,id,subject,g.role,g.organizationWide,g.expiresAt])
          await assignments(sql,ctx.organizationId,id,g.siteIds)
          const expires=new Date(clock().getTime()+24*60*60_000).toISOString()
          await sql.query('INSERT INTO operations_core.membership_invitation(organization_id,id,membership_id,invited_subject,expires_at) VALUES($1,$2,$3,$4,$5)',[ctx.organizationId,invitationId,id,subject,expires])
          await audit(sql,ctx.organizationId,ctx.subject,id)
          return {...safe(result.rows[0]),invitationId,invitationExpiresAt:expires}
        })
        return apiSuccess(data,201)
      }catch(error){return fault(error)}
    },
    async accept(request:Request):Promise<Response>{
      if(request.method!=='POST')return apiError(405)
      try{
        requireOrigin(request,deps.allowedOrigin)
        const input=await readJsonObject(request);keys(input,['invitationId'])
        const id=input.invitationId;if(typeof id!=='string'||!validId(id))throw new ApiFault(400)
        const session=await deps.sessions.readVerifiedSession(request)
        if(!session)throw new ApiFault(401)
        const data=await withTenantTransaction(deps.pool,session,async sql=>{
          const org=session.activeOrganizationId
          const orgActive=(await sql.query<{active:boolean}>('SELECT active FROM operations_core.organization WHERE id=$1 FOR SHARE',[org])).rows[0]?.active
          if(!orgActive)throw new ApiFault(404)
          const inv=(await sql.query<{membership_id:string;expires_at:Date|string}>('SELECT membership_id,expires_at FROM operations_core.membership_invitation WHERE organization_id=$1 AND id=$2 AND invited_subject=$3 AND accepted_at IS NULL AND revoked_at IS NULL',[org,id,session.subject])).rows[0]
          if(!inv||new Date(inv.expires_at).getTime()<=clock().getTime())throw new ApiFault(404)
          // Lock membership first; revocation follows the same lock order.
          const member=(await sql.query<Row>('SELECT id,subject,role,active,organization_wide,expires_at FROM operations_core.membership WHERE organization_id=$1 AND id=$2 AND subject=$3 FOR UPDATE',[org,inv.membership_id,session.subject])).rows[0]
          if(!member||member.active||member.role==='owner'||(member.expires_at&&new Date(member.expires_at).getTime()<=clock().getTime()))throw new ApiFault(404)
          const accepted=await sql.query('UPDATE operations_core.membership_invitation SET accepted_at=$1 WHERE organization_id=$2 AND id=$3 AND invited_subject=$4 AND accepted_at IS NULL AND revoked_at IS NULL RETURNING id',[clock().toISOString(),org,id,session.subject])
          if(accepted.rows.length!==1)throw new ApiFault(404)
          await sql.query('UPDATE operations_core.membership SET active=true WHERE organization_id=$1 AND id=$2',[org,member.id])
          await audit(sql,org,session.subject,member.id)
          return {...safe(member),active:true}
        },deps.now)
        return apiSuccess(data)
      }catch(error){return fault(error)}
    },
    async change(request:Request):Promise<Response>{
      if(request.method!=='PATCH')return apiError(405)
      try{
        requireOrigin(request,deps.allowedOrigin)
        const params=new URL(request.url).searchParams,id=params.get('id')
        if(params.size!==1||!id||!validId(id))throw new ApiFault(400)
        const input=await readJsonObject(request)
        const revoke=input.revoke===true
        keys(input,revoke?['revoke']:['role','organizationWide','siteIds','expiresAt'])
        const g=revoke?null:grant(input,clock())
        const data=await authorizedApi(request,{action:'members:manage'},deps,async(sql,ctx)=>{
          if(id===ctx.membershipId)throw new ApiFault(403)
          const role=await actorRole(sql,ctx.organizationId,ctx.membershipId)
          const m=(await sql.query<Row>('SELECT id,subject,role,active,organization_wide,expires_at FROM operations_core.membership WHERE organization_id=$1 AND id=$2 FOR UPDATE',[ctx.organizationId,id])).rows[0]
          if(!m)throw new ApiFault(404)
          canManage(role,m.role)
          if(g)canManage(role,g.role)
          if(!revoke&&!m.active)throw new ApiFault(409)
          if(revoke){
            await sql.query('UPDATE operations_core.membership_invitation SET revoked_at=$1 WHERE organization_id=$2 AND membership_id=$3 AND accepted_at IS NULL AND revoked_at IS NULL',[clock().toISOString(),ctx.organizationId,id])
            await sql.query('UPDATE operations_core.membership SET active=false WHERE organization_id=$1 AND id=$2',[ctx.organizationId,id])
            await assignments(sql,ctx.organizationId,id,[])
            await audit(sql,ctx.organizationId,ctx.subject,id)
            return {...safe(m),active:false}
          }
          const result=await sql.query<Row>('UPDATE operations_core.membership SET role=$1,organization_wide=$2,expires_at=$3 WHERE organization_id=$4 AND id=$5 RETURNING id,subject,role,active,organization_wide,expires_at',[g!.role,g!.organizationWide,g!.expiresAt,ctx.organizationId,id])
          await assignments(sql,ctx.organizationId,id,g!.siteIds)
          await audit(sql,ctx.organizationId,ctx.subject,id)
          return safe(result.rows[0])
        })
        return apiSuccess(data)
      }catch(error){return fault(error)}
    },
  }
}
