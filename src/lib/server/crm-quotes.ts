import {randomUUID} from 'node:crypto'
import {ApiFault,apiError,apiSuccess,authorizedApi,readJsonObject,validId,type ApiDependencies} from './core-api'
import {requireSameOrigin,exactFields,plainText,auditDomain,domainFault} from './crm-input'
import type {SqlExecutor} from './tenant-transaction'
export type Currency='CLP'|'USD'
type Deps=ApiDependencies&{allowedOrigin:string}
type Quote={id:string;opportunity_id:string;currency:Currency}
type Version={revision:number;valid_until:Date|string;total_minor:string;created_at:Date|string}
type Line={line_no:number;description:string;quantity:number;unit_minor:string;total_minor:string}
const limit=999999999999999999n
function quoteLines(value:unknown){
 if(!Array.isArray(value)||value.length<1||value.length>100)throw new ApiFault(400)
 let sum=0n
 const lines=value.map((item,i)=>{
  if(!item||typeof item!=='object'||Array.isArray(item))throw new ApiFault(400)
  exactFields(item,['description','quantity','unitMinor'])
  const description=plainText(item.description,240),quantity=item.quantity,amount=item.unitMinor
  if(typeof quantity!=='number'||!Number.isInteger(quantity)||quantity<1||quantity>100000||typeof amount!=='string'||! /^(0|[1-9]\d{0,17})$/.test(amount))throw new ApiFault(400)
  const total=BigInt(quantity)*BigInt(amount)
  sum+=total;if(total>limit||sum>limit)throw new ApiFault(400)
  return {lineNo:i+1,description,quantity,unitMinor:amount,totalMinor:total.toString()}
 })
 return {lines,totalMinor:sum.toString()}
}
function validity(value:unknown,now:Date):string{
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)||!Number.isFinite(Date.parse(value))||
 new Date(value).toISOString().slice(0,19)!==value.slice(0,19)||Date.parse(value)<=now.getTime())throw new ApiFault(400)
 return new Date(value).toISOString()
}
async function versionView(sql:SqlExecutor,org:string,quote:Quote,v:Version){
 const rows=(await sql.query<Line>('SELECT line_no,description,quantity,unit_minor::text,total_minor::text FROM operations_core.crm_quote_line WHERE organization_id=$1 AND quote_id=$2 AND revision=$3 ORDER BY line_no',[org,quote.id,v.revision])).rows
 return {id:quote.id,opportunityId:quote.opportunity_id,currency:quote.currency,revision:v.revision,validUntil:new Date(v.valid_until).toISOString(),totalMinor:v.total_minor,createdAt:new Date(v.created_at).toISOString(),
 lines:rows.map(l=>({lineNo:l.line_no,description:l.description,quantity:l.quantity,unitMinor:l.unit_minor,totalMinor:l.total_minor}))}
}
const versionCols='revision,valid_until,total_minor::text,created_at'
export function createQuoteHandler(deps:Deps){
 return async(request:Request):Promise<Response>=>{
  if(!['GET','POST','PATCH'].includes(request.method))return apiError(405)
  try{
   const q=new URL(request.url).searchParams
   for(const k of q.keys())if(!['siteId','id','revision','opportunityId'].includes(k)||q.getAll(k).length!==1)throw new ApiFault(400)
   const siteId=q.get('siteId'),id=q.get('id'),revision=q.get('revision'),opportunityId=q.get('opportunityId')
   if(!siteId||!validId(siteId)||(id!==null&&!validId(id))||(opportunityId!==null&&!validId(opportunityId))||
    (revision!==null&&(!/^\d{1,9}$/.test(revision)||Number(revision)<1)))throw new ApiFault(400)
   if(request.method==='GET'){
    if(id&&opportunityId||revision!==null&&!id||!id&&!opportunityId)throw new ApiFault(400)
    return apiSuccess(await authorizedApi(request,{action:'crm:read',siteId},deps,async(sql,ctx)=>{
     const org=ctx.organizationId
     if(opportunityId){
      if(!(await sql.query('SELECT id FROM operations_core.crm_opportunity WHERE organization_id=$1 AND site_id=$2 AND id=$3',[org,siteId,opportunityId])).rows.length)throw new ApiFault(404)
      const list=(await sql.query('SELECT q.id,q.currency,v.revision,v.total_minor::text,v.valid_until FROM operations_core.crm_quote q JOIN LATERAL (SELECT revision,total_minor,valid_until FROM operations_core.crm_quote_version WHERE organization_id=q.organization_id AND quote_id=q.id ORDER BY revision DESC LIMIT 1) v ON true WHERE q.organization_id=$1 AND q.site_id=$2 AND q.opportunity_id=$3 ORDER BY q.created_at,q.id LIMIT 100',[org,siteId,opportunityId])).rows
      return {quotes:list}
     }
     const quote=(await sql.query<Quote>('SELECT id,opportunity_id,currency FROM operations_core.crm_quote WHERE organization_id=$1 AND site_id=$2 AND id=$3',[org,siteId,id])).rows[0]
     if(!quote)throw new ApiFault(404)
     const versions=(await sql.query<Version>('SELECT '+versionCols+' FROM operations_core.crm_quote_version WHERE organization_id=$1 AND quote_id=$2 ORDER BY revision DESC LIMIT 100',[org,id])).rows
     const chosen=revision===null?versions[0]:(await sql.query<Version>('SELECT '+versionCols+' FROM operations_core.crm_quote_version WHERE organization_id=$1 AND quote_id=$2 AND revision=$3',[org,id,Number(revision)])).rows[0]
     if(!chosen)throw new ApiFault(404)
     return {quote:await versionView(sql,org,quote,chosen),versions:versions.map(v=>({revision:v.revision,totalMinor:v.total_minor,validUntil:new Date(v.valid_until).toISOString()}))}
    }))
   }
   const create=request.method==='POST'
   if(revision!==null||opportunityId!==null||(create?id!==null:id===null))throw new ApiFault(400)
   requireSameOrigin(request,deps.allowedOrigin)
   const input=await readJsonObject(request,64_000)
   exactFields(input,create?['opportunityId','currency','validUntil','lines']:['expectedRevision','validUntil','lines'])
   if(create&&(typeof input.opportunityId!=='string'||!validId(input.opportunityId)||(input.currency!=='CLP'&&input.currency!=='USD')))throw new ApiFault(400)
   if(!create&&(!Number.isInteger(input.expectedRevision)||Number(input.expectedRevision)<1))throw new ApiFault(400)
   const {lines,totalMinor}=quoteLines(input.lines)
   const validUntil=validity(input.validUntil,(deps.now??(()=>new Date()))())
   const result=await authorizedApi(request,{action:'crm:write',siteId},deps,async(sql,ctx)=>{
    const org=ctx.organizationId
    let quote=create?{id:randomUUID(),opportunity_id:input.opportunityId as string,currency:input.currency as Currency}:
     (await sql.query<Quote>('SELECT id,opportunity_id,currency FROM operations_core.crm_quote WHERE organization_id=$1 AND site_id=$2 AND id=$3',[org,siteId,id])).rows[0]
    if(!quote)throw new ApiFault(404)
    // Serialize quote creation/versioning with later order acceptance using
    // the same opportunity row. No locking attempt on immutable versions.
    const opp=(await sql.query<{stage:string;account_id:string}>('SELECT stage,account_id FROM operations_core.crm_opportunity WHERE organization_id=$1 AND site_id=$2 AND id=$3 FOR UPDATE',[org,siteId,quote.opportunity_id])).rows[0]
    if(!opp)throw new ApiFault(404)
    if(!['proposal','negotiation'].includes(opp.stage))throw new ApiFault(409)
    if(!(await sql.query('SELECT id FROM operations_core.crm_account WHERE organization_id=$1 AND site_id=$2 AND id=$3 AND active FOR SHARE',[org,siteId,opp.account_id])).rows.length)throw new ApiFault(409)
    let version=1
    if(create)await sql.query('INSERT INTO operations_core.crm_quote(organization_id,id,site_id,opportunity_id,currency) VALUES($1,$2,$3,$4,$5)',[org,quote.id,siteId,quote.opportunity_id,quote.currency])
    else{
     const latest=(await sql.query<{revision:number}>('SELECT revision FROM operations_core.crm_quote_version WHERE organization_id=$1 AND quote_id=$2 ORDER BY revision DESC LIMIT 1',[org,quote.id])).rows[0]
     if(!latest||latest.revision!==input.expectedRevision)throw new ApiFault(409)
     version=latest.revision+1
    }
    const v=(await sql.query<Version>(`INSERT INTO operations_core.crm_quote_version(organization_id,quote_id,revision,valid_until,total_minor,created_by)
     VALUES($1,$2,$3,$4,$5::bigint,$6) RETURNING ${versionCols}`,[org,quote.id,version,validUntil,totalMinor,ctx.subject])).rows[0]
    for(const line of lines)await sql.query('INSERT INTO operations_core.crm_quote_line(organization_id,quote_id,revision,line_no,description,quantity,unit_minor,total_minor) VALUES($1,$2,$3,$4,$5,$6,$7::bigint,$8::bigint)',[org,quote.id,version,line.lineNo,line.description,line.quantity,line.unitMinor,line.totalMinor])
    await auditDomain(sql,org,ctx.subject,'crm:write','crm_quote',quote.id)
    return versionView(sql,org,quote,v)
   })
   return apiSuccess(result,create?201:200)
  }catch(error){return domainFault(error)}
 }
}
