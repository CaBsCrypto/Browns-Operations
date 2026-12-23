// Opt-in dev fixture only: in-memory database, public fictitious identities,
// no biometrics, actual authentication, external DSN, or production data.
import {PGlite} from '@electric-sql/pglite'
import {readdir,readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {apiError,type ApiDependencies} from './core-api'
import {createTotemQaAdapter} from './totem-qa-adapter'
import {allowLocalCrmQA} from './crm-local-qa'
export function allowLocalTotemQA(request:Request,mode:string|undefined,enabled:string|undefined){
 return ['GET','POST'].includes(request.method)&&allowLocalCrmQA(request,mode,enabled)
}
export async function createLocalTotemFixture(){
 const db=new PGlite()
 try{
  const dir=join(process.cwd(),'db','migrations')
  for(const file of (await readdir(dir)).filter(n=>n.endsWith('.sql')).sort())await db.exec(await readFile(join(dir,file),'utf8'))
  await db.exec(`CREATE ROLE totem_local_qa NOLOGIN NOSUPERUSER NOBYPASSRLS;
   GRANT USAGE ON SCHEMA operations_core TO totem_local_qa;
   GRANT SELECT,UPDATE ON operations_core.organization,operations_core.site,operations_core.membership,operations_core.employee TO totem_local_qa;
   GRANT SELECT ON operations_core.membership_site TO totem_local_qa;
   GRANT SELECT,INSERT ON operations_core.attendance_event,operations_core.audit_event TO totem_local_qa;
   INSERT INTO operations_core.organization(id,name) VALUES ('qa','Synthetic Totem'),('other','Other synthetic tenant');
   INSERT INTO operations_core.site(organization_id,id,name) VALUES ('qa','sa','Synthetic A'),('other','sb','Synthetic B');
   INSERT INTO operations_core.membership(organization_id,id,subject,role,organization_wide) VALUES ('qa','m1','fixture-qa-1001','employee',true),('qa','m2','fixture-qa-1002','employee',true),('other','m3','fixture-other','employee',true);
   INSERT INTO operations_core.employee(organization_id,id,site_id,employee_code,display_name,membership_id) VALUES ('qa','qa-1001','sa','QA1','Persona QA 01','m1'),('qa','qa-1002','sa','QA2','Persona QA 02','m2'),('other','qa-1003','sb','QA3','Otra organización ficticia','m3');
   SET ROLE totem_local_qa;`)
 }catch(e){await db.close();throw e}
 let tail=Promise.resolve(),poisoned=false,requestCount=0
 const pool:ApiDependencies['pool']={connect:async()=>{const previous=tail;let unlock!:()=>void;tail=new Promise<void>(resolve=>{unlock=resolve});await previous
  if(poisoned){unlock();throw Error('Fixture requires restart')}
  return {query:<T>(sql:string,params?:readonly unknown[])=>db.query<T>(sql,params?[...params]:undefined),release:async(discard:boolean)=>{if(discard)poisoned=true;unlock()}}
 }}
 const handle=createTotemQaAdapter(pool)
 return {async handle(request:Request){if(++requestCount>200)return apiError(503);return handle(request)},
 close:()=>db.close()
 }
}
type Fixture=Awaited<ReturnType<typeof createLocalTotemFixture>>
let fixture:Promise<Fixture>|undefined
export async function runLocalTotemQA(request:Request,mode:string|undefined,enabled:string|undefined){
 if(!allowLocalTotemQA(request,mode,enabled))return apiError(503)
 try{fixture??=createLocalTotemFixture();return (await fixture).handle(request)}catch{return apiError(503)}
}
