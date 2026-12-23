// Shared synthetic attendance adapter: fixed terminal and two publicly known
// fictional profiles. Its caller must enforce local opt-in and origin checks.
import {apiError,validId,type ApiDependencies} from './core-api'
import {createTerminalAttendanceHandler} from './terminal-attendance'
import {createAttendanceHandler} from './people-attendance'
import {createAttendanceHistoryHandler} from './attendance-history'
import {TOTEM_FIXTURE_PEOPLE} from '../operations/totem-local-qa'
const ORIGIN='https://totem-qa.invalid'
const site='sa'
const subjectFor=(id:string)=>'fixture-'+id
const expires=()=>new Date(Date.now()+60_000).toISOString()
export function createTotemQaAdapter(pool:ApiDependencies['pool']){
 const deps=(id:string):ApiDependencies=>({pool,sessions:{readVerifiedSession:async()=>({subject:subjectFor(id),activeOrganizationId:'qa',expiresAt:expires(),revoked:false})}})
 const terminal=createTerminalAttendanceHandler({pool,allowedOrigin:ORIGIN,
  terminalAuthority:{readVerifiedTerminal:async()=>({deviceId:'qa-totem',organizationId:'qa',siteId:site,expiresAt:expires(),active:true})},
  verifier:{verify:async input=>{
   const person=TOTEM_FIXTURE_PEOPLE.find(p=>p.id===input.selectedEmployeeId&&p.code===input.credential)
   if(!person||input.method!=='code')return null
   return {subject:subjectFor(person.id),employeeId:person.id,organizationId:'qa',siteId:site,deviceId:'qa-totem',method:'code',expiresAt:expires(),revoked:false}
  }}
 })
 return async function handle(request:Request){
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
 }
}
