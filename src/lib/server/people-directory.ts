import {randomUUID} from 'node:crypto'
import {ApiFault,apiError,apiSuccess,authorizedApi,mapApiError,readJsonObject,validId,type ApiDependencies} from './core-api'
import type {SqlExecutor} from './tenant-transaction'

type DirectoryDependencies=ApiDependencies&{allowedOrigin:string}
type EmployeeRow={id:string;site_id:string;employee_code:string;display_name:string;active:boolean}
function selectors(r:Request,withId=false){
 const p=new URL(r.url).searchParams,siteId=p.get('siteId'),id=p.get('id')
 if(p.size!==(withId?2:1)||!siteId||!validId(siteId)||(withId&&(!id||!validId(id)))||(!withId&&id!==null))throw new ApiFault(400)
 return {siteId,id}
}
function exact(input:Record<string,unknown>,allowed:string[]){
 if(Object.keys(input).length!==allowed.length||Object.keys(input).some(k=>!allowed.includes(k)))throw new ApiFault(400)
}
function requireOrigin(request:Request,configured:string){
 let origin:string;try{origin=new URL(configured).origin}catch{throw new ApiFault(503)}
 if(!origin.startsWith('https://')||request.headers.get('origin')!==origin||request.headers.get('sec-fetch-site')==='cross-site')throw new ApiFault(403)
}
async function audit(sql:SqlExecutor,org:string,actor:string,id:string){
 await sql.query(`INSERT INTO operations_core.audit_event(organization_id,id,actor_subject,action,resource_type,resource_id,outcome,occurred_at,correlation_id)
 VALUES($1,$2,$3,'people:manage','employee',$4,'allowed',now(),$5)`,[org,randomUUID(),actor,id,randomUUID()])
}
function view(row:EmployeeRow){return {id:row.id,siteId:row.site_id,code:row.employee_code,displayName:row.display_name,active:row.active}}
function fault(error:unknown){if(error&&typeof error==='object'&&'code'in error&&error.code==='23505')return apiError(409);return mapApiError(error)}
export function createPeopleDirectoryHandler(deps:DirectoryDependencies){
 return async(request:Request):Promise<Response>=>{
  if(!['GET','POST','PATCH'].includes(request.method))return apiError(405)
  try{
   const {siteId,id}=selectors(request,request.method==='PATCH')
   if(request.method==='GET')return apiSuccess(await authorizedApi(request,{action:'people:directory',siteId},deps,async(sql,ctx)=>{
    const {rows}=await sql.query<EmployeeRow>('SELECT id,site_id,employee_code,display_name,active FROM operations_core.employee WHERE organization_id=$1 AND site_id=$2 AND active ORDER BY id LIMIT 100',[ctx.organizationId,siteId])
    return {employees:rows.map(view)}
   }))
   requireOrigin(request,deps.allowedOrigin)
   const input=await readJsonObject(request)
   if(request.method==='POST'){
    exact(input,['code','displayName','membershipId'])
    const {code,displayName,membershipId}=input
    if(typeof code!=='string'||!validId(code)||code.length>64||typeof displayName!=='string'||!displayName.trim()||displayName.trim().length>120||/[\u0000-\u001f\u007f]/.test(displayName)||(membershipId!==null&&(typeof membershipId!=='string'||!validId(membershipId))))throw new ApiFault(400)
    const data=await authorizedApi(request,{action:'people:manage',siteId},deps,async(sql,ctx)=>{
     if(membershipId!==null){
      const m=await sql.query('SELECT m.id FROM operations_core.membership m WHERE m.organization_id=$1 AND m.id=$2 AND m.active AND (m.expires_at IS NULL OR m.expires_at>$4::timestamptz) AND (m.organization_wide OR EXISTS(SELECT 1 FROM operations_core.membership_site s WHERE s.organization_id=m.organization_id AND s.membership_id=m.id AND s.site_id=$3)) FOR SHARE',[ctx.organizationId,membershipId,siteId,(deps.now??(()=>new Date()))().toISOString()])
      if(m.rows.length!==1)throw new ApiFault(404)
     }
     const employeeId=randomUUID()
     const result=await sql.query<EmployeeRow>('INSERT INTO operations_core.employee(organization_id,id,site_id,employee_code,display_name,membership_id) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,site_id,employee_code,display_name,active',[ctx.organizationId,employeeId,siteId,code,displayName.trim(),membershipId])
     await audit(sql,ctx.organizationId,ctx.subject,employeeId)
     return view(result.rows[0])
    })
    return apiSuccess(data,201)
   }
   exact(input,['active']);if(input.active!==false)throw new ApiFault(400)
   return apiSuccess(await authorizedApi(request,{action:'people:manage',siteId},deps,async(sql,ctx)=>{
    const result=await sql.query<EmployeeRow>('UPDATE operations_core.employee SET active=false,deactivated_at=now() WHERE organization_id=$1 AND site_id=$2 AND id=$3 AND active RETURNING id,site_id,employee_code,display_name,active',[ctx.organizationId,siteId,id])
    if(result.rows.length!==1)throw new ApiFault(404)
    await audit(sql,ctx.organizationId,ctx.subject,id!)
    return view(result.rows[0])
   }))
  }catch(error){return fault(error)}
 }
}
