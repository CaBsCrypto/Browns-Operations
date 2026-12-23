import {randomUUID} from 'node:crypto'
import {ApiFault,apiError,apiSuccess,authorizedApi,readJsonObject,validId,type ApiDependencies} from './core-api'
import {requireSameOrigin,exactFields,plainText,normalizedKey,auditDomain,domainFault} from './crm-input'
type Deps=ApiDependencies&{allowedOrigin:string}
type Account={id:string;name:string;reference:string|null;active:boolean}
type Contact={id:string;account_id:string;name:string;email:string|null;phone:string|null;active:boolean}
function accountInput(input:Record<string,unknown>){
 const name=plainText(input.name),reference=input.reference===null?null:plainText(input.reference,64)
 return {name,nameKey:normalizedKey(name),reference,referenceKey:reference===null?null:normalizedKey(reference)}
}
function contactInput(input:Record<string,unknown>){
 const name=plainText(input.name),email=input.email===null?null:plainText(input.email,254),phone=input.phone===null?null:plainText(input.phone,40)
 if(email!==null&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw new ApiFault(400)
 if(phone!==null&&!/^[+0-9(). -]+$/.test(phone))throw new ApiFault(400)
 return {name,email,phone,contactKey:email?'email:'+normalizedKey(email):'name:'+normalizedKey(name)}
}
const accountView=(r:Account)=>({id:r.id,name:r.name,reference:r.reference,active:r.active})
const contactView=(r:Contact)=>({id:r.id,accountId:r.account_id,name:r.name,email:r.email,phone:r.phone,active:r.active})
export function createCrmDirectoryHandler(deps:Deps){
 return async(request:Request):Promise<Response>=>{
  if(!['GET','POST','PATCH'].includes(request.method))return apiError(405)
  try{
   const q=new URL(request.url).searchParams
   for(const k of q.keys())if(!['siteId','kind','q','accountId','id'].includes(k)||q.getAll(k).length!==1)throw new ApiFault(400)
   const siteId=q.get('siteId'),kind=q.get('kind'),id=q.get('id'),accountId=q.get('accountId'),search=q.get('q')
   if(!siteId||!validId(siteId)||(kind!=='accounts'&&kind!=='contacts')||(id!==null&&!validId(id))||(accountId!==null&&!validId(accountId))||
    (kind==='accounts'&&accountId!==null))throw new ApiFault(400)
   if(request.method==='GET'){
    if(id!==null)throw new ApiFault(400)
    const term=search===null?'':plainText(search,100).toLocaleLowerCase('en-US')
    const result=await authorizedApi(request,{action:'crm:read',siteId},deps,async(sql,ctx)=>{
     if(kind==='accounts'){
      const rows=(await sql.query<Account>('SELECT id,name,reference,active FROM operations_core.crm_account WHERE organization_id=$1 AND site_id=$2 AND active AND ($3=\'\' OR strpos(lower(name),$3)>0 OR strpos(lower(coalesce(reference,\'\')),$3)>0) ORDER BY name_key,id LIMIT 100',[ctx.organizationId,siteId,term])).rows
      return {accounts:rows.map(accountView)}
     }
     if(accountId&&!(await sql.query('SELECT id FROM operations_core.crm_account WHERE organization_id=$1 AND site_id=$2 AND id=$3 AND active',[ctx.organizationId,siteId,accountId])).rows.length)throw new ApiFault(404)
     const rows=(await sql.query<Contact>(`SELECT c.id,c.account_id,c.name,c.email,c.phone,c.active FROM operations_core.crm_contact c JOIN operations_core.crm_account a ON a.organization_id=c.organization_id AND a.id=c.account_id AND a.site_id=c.site_id
     WHERE c.organization_id=$1 AND c.site_id=$2 AND c.active AND a.active AND ($3::text IS NULL OR c.account_id=$3) AND ($4='' OR strpos(lower(c.name),$4)>0 OR strpos(lower(coalesce(c.email,'')),$4)>0) ORDER BY c.name,c.id LIMIT 100`,[ctx.organizationId,siteId,accountId,term])).rows
     return {contacts:rows.map(contactView)}
    })
    return apiSuccess(result)
   }
   requireSameOrigin(request,deps.allowedOrigin)
   const create=request.method==='POST'
   if(search!==null||accountId!==null||(create?id!==null:id===null))throw new ApiFault(400)
   const input=await readJsonObject(request)
   if(kind==='accounts'){
    exactFields(input,create?['name','reference']:['name','reference','active'])
    if(!create&&typeof input.active!=='boolean')throw new ApiFault(400)
    const a=accountInput(input)
    const result=await authorizedApi(request,{action:'crm:write',siteId},deps,async(sql,ctx)=>{
     const rowId=create?randomUUID():id!
     const rows=create?await sql.query<Account>('INSERT INTO operations_core.crm_account(organization_id,id,site_id,name,name_key,reference,reference_key) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id,name,reference,active',[ctx.organizationId,rowId,siteId,a.name,a.nameKey,a.reference,a.referenceKey]):
      await sql.query<Account>('UPDATE operations_core.crm_account SET name=$1,name_key=$2,reference=$3,reference_key=$4,active=$5 WHERE organization_id=$6 AND site_id=$7 AND id=$8 RETURNING id,name,reference,active',[a.name,a.nameKey,a.reference,a.referenceKey,input.active,ctx.organizationId,siteId,rowId])
     if(rows.rows.length!==1)throw new ApiFault(404)
     await auditDomain(sql,ctx.organizationId,ctx.subject,'crm:write','crm_account',rowId)
     return accountView(rows.rows[0])
    })
    return apiSuccess(result,create?201:200)
   }
   exactFields(input,create?['accountId','name','email','phone']:['name','email','phone','active'])
   if(create&&(typeof input.accountId!=='string'||!validId(input.accountId)))throw new ApiFault(400)
   if(!create&&typeof input.active!=='boolean')throw new ApiFault(400)
   const c=contactInput(input)
   const result=await authorizedApi(request,{action:'crm:write',siteId},deps,async(sql,ctx)=>{
    const rowId=create?randomUUID():id!
    if(create&&!(await sql.query('SELECT id FROM operations_core.crm_account WHERE organization_id=$1 AND site_id=$2 AND id=$3 AND active FOR SHARE',[ctx.organizationId,siteId,input.accountId])).rows.length)throw new ApiFault(404)
    const rows=create?await sql.query<Contact>('INSERT INTO operations_core.crm_contact(organization_id,id,site_id,account_id,name,contact_key,email,phone) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,account_id,name,email,phone,active',[ctx.organizationId,rowId,siteId,input.accountId,c.name,c.contactKey,c.email,c.phone]):
     await sql.query<Contact>('UPDATE operations_core.crm_contact SET name=$1,contact_key=$2,email=$3,phone=$4,active=$5 WHERE organization_id=$6 AND site_id=$7 AND id=$8 RETURNING id,account_id,name,email,phone,active',[c.name,c.contactKey,c.email,c.phone,input.active,ctx.organizationId,siteId,rowId])
    if(rows.rows.length!==1)throw new ApiFault(404)
    await auditDomain(sql,ctx.organizationId,ctx.subject,'crm:write','crm_contact',rowId)
    return contactView(rows.rows[0])
   })
   return apiSuccess(result,create?201:200)
  }catch(error){return domainFault(error)}
 }
}
