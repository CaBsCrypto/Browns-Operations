// Opt-in dev fixture only: in-memory database, public fictitious identities,
// no biometrics, actual authentication, external DSN, or production data.
import {PGlite} from '@electric-sql/pglite'
import {readdir,readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {apiError,validId,type ApiDependencies} from './core-api'
import {createTerminalAttendanceHandler} from './terminal-attendance'
import {createAttendanceHandler} from './people-attendance'
import {createAttendanceHistoryHandler} from './attendance-history'
import {allowLocalCrmQA} from './crm-local-qa'
import {TOTEM_FIXTURE_PEOPLE} from '../operations/totem-local-qa'
const ORIGIN='https://totem-qa.invalid'
const site='sa'
const subjectFor=(id:string)=>'fixture-'+id
const expires=()=>new Date(Date.now()+60_000).toISOString()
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
 const deps=(id:string):ApiDependencies=>({pool,sessions:{readVerifiedSession:async()=>({subject:subjectFor(id),activeOrganizationId:'qa',expiresAt:expires(),revoked:false})}})
 const terminal=createTerminalAttendanceHandler({pool,allowedOrigin:ORIGIN,
  terminalAuthority:{readVerifiedTerminal:async()=>({deviceId:'qa-totem',organizationId:'qa',siteId:site,expiresAt:expires(),active:true})},
  verifier:{verify:async input=>{
   const person=TOTEM_FIXTURE_PEOPLE.find(p=>p.id===input.selectedEmployeeId&&p.code===input.credential)
   if(!person||input.method!=='code')return null
   return {subject:subjectFor(person.id),employeeId:person.id,organizationId:'qa',siteId:site,deviceId:'qa-totem',method:'code',expiresAt:expires(),revoked:false}
  }}
 })
 return {
 async handle(request:Request){
  if(++requestCount>200)return apiError(503)
  const q=new URL(request.url).searchParams
  if(request.method==='POST'){
   if(q.size)return apiError(400)
   // The outer route has verified the real HTTP loopback origin. Replace it
   // with the internal server-authored HTTPS origin, leaving domain checks intact.
   const headers=new Headers({origin:ORIGIN})
   for(const name of ['content-type','content-length','idempotency-key']){const value=request.headers.get(name);if(value!==null)headers.set(name,value)}
   const init:RequestInit&{duplex?:'half'}={method:'POST',headers}
   if(request.body){init.body=request.body;init.duplex='half'}
   return terminal(new Request(ORIGIN+'/terminal',init))
  }
  if(request.method!=='GET')return apiError(405)
  const person=q.get('employeeId'),kind=q.get('kind')
  if(!person||!TOTEM_FIXTURE_PEOPLE.some(p=>p.id===person))return apiError(404)
  const valid=kind==='history'?['employeeId','kind','afterSequence']:kind==='receipt'?['employeeId','kind','requestKey']:[]
  for(const k of q.keys())if(!valid.includes(k)||q.getAll(k).length!==1)return apiError(400)
  if(kind==='receipt'){
   const key=q.get('requestKey')
   if(!key||!validId(key)||key.length<16)return apiError(400)
   return createAttendanceHandler({...deps(person),allowedOrigin:ORIGIN})(new Request(ORIGIN+'/attendance?siteId='+site+'&requestKey='+key))
  }
  if(kind==='history'){
   const cursor=q.get('afterSequence')??'0'
   if(!/^\d{1,10}$/.test(cursor))return apiError(400)
   const now=Date.now(),params=new URLSearchParams({mode:'self',siteId:site,from:new Date(now-31*86400_000).toISOString(),to:new Date(now+3600_000).toISOString(),afterSequence:cursor,limit:'100'})
   return createAttendanceHistoryHandler(deps(person))(new Request(ORIGIN+'/history?'+params))
  }
  return apiError(400)
 },
 close:()=>db.close()
 }
}
type Fixture=Awaited<ReturnType<typeof createLocalTotemFixture>>
let fixture:Promise<Fixture>|undefined
export async function runLocalTotemQA(request:Request,mode:string|undefined,enabled:string|undefined){
 if(!allowLocalTotemQA(request,mode,enabled))return apiError(503)
 try{fixture??=createLocalTotemFixture();return (await fixture).handle(request)}catch{return apiError(503)}
}
