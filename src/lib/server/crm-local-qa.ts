// Synthetic-only local dev fixture. Shared in this server process, reset on
// restart: no external DSN, credentials, disk file or actual customer's data.
import {PGlite} from '@electric-sql/pglite'
import {readdir,readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {apiError,type ApiDependencies} from './core-api'
import {createPipelineHandler} from './crm-pipeline'
import {createQuoteHandler} from './crm-quotes'
import {createQuoteAcceptanceHandler} from './quote-acceptance'
import {createWorkPlanningHandler} from './work-planning'
import {allowLocalManagementQA} from './management-local-qa'

const FIXTURE_ORIGIN='https://crm-qa.invalid'
export function allowLocalCrmQA(request:Request,mode:string|undefined,enabled:string|undefined){
 if(!allowLocalManagementQA(request,mode,enabled))return false
 // Browser POST/PATCH must carry this exact loopback Origin. Never accept
 // a client-supplied role/tenant or relax the domain's HTTPS origin requirement.
 return request.method==='GET'||(['POST','PATCH'].includes(request.method)&&
  request.headers.get('origin')==='http://'+request.headers.get('host')&&
  request.headers.get('sec-fetch-site')!=='cross-site')
}
export async function createLocalCrmFixture(){
 const db=new PGlite()
 try{
  const dir=join(process.cwd(),'db','migrations')
  for(const file of (await readdir(dir)).filter(n=>n.endsWith('.sql')).sort())await db.exec(await readFile(join(dir,file),'utf8'))
  await db.exec(`CREATE ROLE crm_local_qa NOLOGIN NOSUPERUSER NOBYPASSRLS;
   GRANT USAGE ON SCHEMA operations_core TO crm_local_qa;
   GRANT SELECT,UPDATE ON operations_core.organization,operations_core.site,operations_core.membership TO crm_local_qa;
   GRANT SELECT ON operations_core.membership_site TO crm_local_qa;
   GRANT SELECT,UPDATE ON operations_core.crm_account,operations_core.crm_contact TO crm_local_qa;
   GRANT SELECT,INSERT,UPDATE ON operations_core.crm_opportunity TO crm_local_qa;
   GRANT SELECT,INSERT ON operations_core.crm_opportunity_history,operations_core.audit_event TO crm_local_qa;
   GRANT SELECT,INSERT ON operations_core.crm_quote,operations_core.crm_quote_version,operations_core.crm_quote_line,operations_core.work_order,operations_core.quote_acceptance,operations_core.work_order_history TO crm_local_qa;
   GRANT SELECT ON operations_core.work_task TO crm_local_qa;
   INSERT INTO operations_core.organization(id,name) VALUES ('qa','Synthetic CRM'),('other','Other synthetic tenant');
   INSERT INTO operations_core.site(organization_id,id,name) VALUES ('qa','sa','Synthetic A'),('other','sb','Synthetic B');
   INSERT INTO operations_core.membership(organization_id,id,subject,role,organization_wide) VALUES ('qa','seller','qa-sales','sales',true),('other','other-seller','other-sales','sales',true);
   INSERT INTO operations_core.crm_account(organization_id,id,site_id,name,name_key) VALUES ('qa','account','sa','Fictional account','fictional account'),('other','other-account','sb','Other fixture','other fixture');
   SET ROLE crm_local_qa;`)
 }catch(e){await db.close();throw e}
 let tail=Promise.resolve(),poisoned=false,requestCount=0
 const deps:ApiDependencies={sessions:{readVerifiedSession:async()=>({subject:'qa-sales',activeOrganizationId:'qa',expiresAt:new Date(Date.now()+60_000).toISOString(),revoked:false})},
 pool:{connect:async()=>{const previous=tail;let unlock!:()=>void;tail=new Promise<void>(resolve=>{unlock=resolve});await previous
  if(poisoned){unlock();throw Error('Fixture requires restart')}
  return {query:<T>(sql:string,params?:readonly unknown[])=>db.query<T>(sql,params?[...params]:undefined),release:async(discard:boolean)=>{if(discard)poisoned=true;unlock()}}
 }}}
 const domain={...deps,allowedOrigin:FIXTURE_ORIGIN}
 const handlers={pipeline:createPipelineHandler(domain),quote:createQuoteHandler(domain),acceptance:createQuoteAcceptanceHandler(domain),orders:createWorkPlanningHandler(domain)}

 // Internal adapter called only after the outer request has passed local
 // Origin/forwarding checks. Rebuild the server-authored URL and headers; the
 // original method/body flow through the production domain validation.
 return {
  async handle(request:Request){
   if(++requestCount>200)return apiError(503)
   const source=new URL(request.url)
   if(source.searchParams.getAll('resource').length>1)return apiError(400)
   const resource=source.searchParams.get('resource')??'pipeline'
   if(resource!=='pipeline'&&resource!=='quote'&&resource!=='acceptance'&&resource!=='orders')return apiError(400)
   // Orders are read-only here: the synthetic sales actor must not plan work.
   if(resource==='orders'&&request.method!=='GET')return apiError(405)
   source.searchParams.delete('resource')
   const target=new URL('/'+resource+source.search,FIXTURE_ORIGIN)
   const handler=handlers[resource]
   const headers=new Headers()
   if(request.method!=='GET'){
    headers.set('origin',FIXTURE_ORIGIN)
    const contentType=request.headers.get('content-type')
    if(contentType)headers.set('content-type',contentType)
    const length=request.headers.get('content-length')
    if(length)headers.set('content-length',length)
   }
   const init:RequestInit&{duplex?:'half'}={method:request.method,headers}
   if(request.body){init.body=request.body;init.duplex='half'}
   return handler(new Request(target,init))
  },
  close:()=>db.close(),
 }
}
type Fixture=Awaited<ReturnType<typeof createLocalCrmFixture>>
let fixture:Promise<Fixture>|undefined
export async function runLocalCrmQA(request:Request,mode:string|undefined,enabled:string|undefined):Promise<Response>{
 if(!allowLocalCrmQA(request,mode,enabled))return apiError(503)
 try{
  fixture??=createLocalCrmFixture()
  return (await fixture).handle(request)
 }catch{return apiError(503)}
}
