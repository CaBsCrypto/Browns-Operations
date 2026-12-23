import {randomUUID} from 'node:crypto'
import {ApiFault,apiError,apiSuccess,authorizedApi,mapApiError,readJsonObject,validId,type ApiDependencies} from './core-api'
import type {SqlExecutor} from './tenant-transaction'
type Deps=ApiDependencies&{allowedOrigin:string}
type Break={startsAt:string;endsAt:string}
type Shift={startsAt:string;endsAt:string;breaks:Break[]}
type ShiftRow={schedule_id:string;revision:number;employee_id:string;site_id:string;timezone:string;starts_at:Date|string;ends_at:Date|string;planned_breaks:Break[];cancelled:boolean}
const asIso=(value:Date|string)=>new Date(value).toISOString()
function instant(value:unknown):string{
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)||!Number.isFinite(Date.parse(value)))throw new ApiFault(400)
 const local=value.slice(0,19)
 if(!Number.isFinite(Date.parse(local+'Z'))||new Date(local+'Z').toISOString().slice(0,19)!==local||local.startsWith('0000'))throw new ApiFault(400)
 return new Date(value).toISOString()
}
function exact(input:Record<string,unknown>,keys:string[]){
 if(Object.keys(input).length!==keys.length||Object.keys(input).some(k=>!keys.includes(k)))throw new ApiFault(400)
}
function interval(start:unknown,end:unknown):Break{
 const startsAt=instant(start),endsAt=instant(end)
 if(startsAt>=endsAt)throw new ApiFault(400)
 return {startsAt,endsAt}
}
function shift(input:Record<string,unknown>):Shift{
 const span=interval(input.startsAt,input.endsAt)
 if(Date.parse(span.endsAt)-Date.parse(span.startsAt)>48*3600_000||!Array.isArray(input.breaks)||input.breaks.length>5)throw new ApiFault(400)
 const breaks=input.breaks.map(b=>{
  if(!b||typeof b!=='object'||Array.isArray(b))throw new ApiFault(400)
  exact(b,['startsAt','endsAt']);return interval(b.startsAt,b.endsAt)
 }).sort((a,b)=>a.startsAt.localeCompare(b.startsAt))
 for(let i=0;i<breaks.length;i++){
  const b=breaks[i]
  if(b.startsAt<span.startsAt||b.endsAt>span.endsAt||(i>0&&breaks[i-1].endsAt>b.startsAt))throw new ApiFault(400)
 }
 return {...span,breaks}
}
function requireOrigin(request:Request,configured:string){
 let origin:string;try{origin=new URL(configured).origin}catch{throw new ApiFault(503)}
 if(!origin.startsWith('https://')||request.headers.get('origin')!==origin||request.headers.get('sec-fetch-site')==='cross-site')throw new ApiFault(403)
}
function local(instant:string,timezone:string){
 const parts=new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23',timeZoneName:'longOffset'}).formatToParts(new Date(instant))
 const p=Object.fromEntries(parts.map(x=>[x.type,x.value]))
 return {date:p.year+'-'+p.month+'-'+p.day,time:p.hour+':'+p.minute+':'+p.second,offset:p.timeZoneName}
}
function view(row:ShiftRow){
 const startsAt=asIso(row.starts_at),endsAt=asIso(row.ends_at)
 return {id:row.schedule_id,revision:row.revision,employeeId:row.employee_id,siteId:row.site_id,timezone:row.timezone,startsAt,endsAt,
  startLocal:local(startsAt,row.timezone),endLocal:local(endsAt,row.timezone),breaks:row.planned_breaks,cancelled:row.cancelled}
}
async function audit(sql:SqlExecutor,org:string,actor:string,id:string){
 await sql.query(`INSERT INTO operations_core.audit_event(organization_id,id,actor_subject,action,resource_type,resource_id,outcome,occurred_at,correlation_id)
 VALUES($1,$2,$3,'people:manage','shift',$4,'allowed',now(),$5)`,[org,randomUUID(),actor,id,randomUUID()])
}
const columns='schedule_id,revision,employee_id,site_id,timezone,starts_at,ends_at,planned_breaks,cancelled'
export function createScheduleHandler(deps:Deps){
 return async(request:Request):Promise<Response>=>{
  if(!['GET','POST','PATCH'].includes(request.method))return apiError(405)
  try{
   const q=new URL(request.url).searchParams,siteId=q.get('siteId'),id=q.get('id')
   if(!siteId||!validId(siteId)||(id!==null&&!validId(id)))throw new ApiFault(400)
   if(request.method==='GET'){
    const history=id!==null
    if(history?q.size!==2:q.size!==3||!q.has('from')||!q.has('to'))throw new ApiFault(400)
    const range=history?null:interval(q.get('from'),q.get('to'))
    if(range&&Date.parse(range.endsAt)-Date.parse(range.startsAt)>32*86400_000)throw new ApiFault(400)
    return apiSuccess(await authorizedApi(request,{action:'attendance:review',siteId},deps,async(sql,ctx)=>{
     const rows=history?(await sql.query<ShiftRow>('SELECT '+columns+' FROM operations_core.shift_revision WHERE organization_id=$1 AND site_id=$2 AND schedule_id=$3 ORDER BY revision DESC LIMIT 100',[ctx.organizationId,siteId,id])).rows:
      (await sql.query<ShiftRow>(`SELECT * FROM (SELECT DISTINCT ON (schedule_id) ${columns} FROM operations_core.shift_revision
      WHERE organization_id=$1 AND site_id=$2 ORDER BY schedule_id,revision DESC) s WHERE NOT cancelled AND starts_at<$4 AND ends_at>$3 ORDER BY starts_at,schedule_id LIMIT 200`,[ctx.organizationId,siteId,range!.startsAt,range!.endsAt])).rows
     if(history&&!rows.length)throw new ApiFault(404)
     return {shifts:rows.map(view)}
    }))
   }
   const create=request.method==='POST'
   if(create?q.size!==1||id!==null:q.size!==2||id===null)throw new ApiFault(400)
   requireOrigin(request,deps.allowedOrigin)
   const input=await readJsonObject(request)
   const cancel=!create&&input.cancelled===true
   exact(input,create?['employeeId','startsAt','endsAt','breaks']:cancel?['expectedRevision','cancelled']:['expectedRevision','startsAt','endsAt','breaks'])
   if(create&&(typeof input.employeeId!=='string'||!validId(input.employeeId)))throw new ApiFault(400)
   if(!create&&(!Number.isInteger(input.expectedRevision)||Number(input.expectedRevision)<1))throw new ApiFault(400)
   const plan=cancel?null:shift(input)
   const data=await authorizedApi(request,{action:'people:manage',siteId},deps,async(sql,ctx)=>{
    const org=ctx.organizationId, scheduleId=create?randomUUID():id!
    // Serialize plan writes via stable employee row; re-read latest version after lock.
    const initial=create?null:(await sql.query<ShiftRow>('SELECT '+columns+' FROM operations_core.shift_revision WHERE organization_id=$1 AND schedule_id=$2 AND site_id=$3 ORDER BY revision DESC LIMIT 1',[org,scheduleId,siteId])).rows[0]
    if(!create&&!initial)throw new ApiFault(404)
    const employeeId=create?input.employeeId as string:initial!.employee_id
    const employee=await sql.query('SELECT id FROM operations_core.employee WHERE organization_id=$1 AND id=$2 AND site_id=$3 AND active FOR UPDATE',[org,employeeId,siteId])
    if(employee.rows.length!==1)throw new ApiFault(404)
    const current=create?null:(await sql.query<ShiftRow>('SELECT '+columns+' FROM operations_core.shift_revision WHERE organization_id=$1 AND schedule_id=$2 AND site_id=$3 ORDER BY revision DESC LIMIT 1',[org,scheduleId,siteId])).rows[0]
    if(!create&&(!current||current.revision!==input.expectedRevision||current.cancelled))throw new ApiFault(409)
    const tz=(await sql.query<{timezone:string}>('SELECT timezone FROM operations_core.site WHERE organization_id=$1 AND id=$2',[org,siteId])).rows[0]?.timezone
    if(!tz)throw new ApiFault(404)
    const span=plan??{startsAt:asIso(current!.starts_at),endsAt:asIso(current!.ends_at),breaks:current!.planned_breaks}
    if(!cancel){
     const overlap=await sql.query(`SELECT schedule_id FROM (SELECT DISTINCT ON (schedule_id) schedule_id,starts_at,ends_at,cancelled
      FROM operations_core.shift_revision WHERE organization_id=$1 AND employee_id=$2 ORDER BY schedule_id,revision DESC) s
      WHERE NOT cancelled AND schedule_id<>$3 AND starts_at<$5 AND ends_at>$4 LIMIT 1`,[org,employeeId,scheduleId,span.startsAt,span.endsAt])
     if(overlap.rows.length)throw new ApiFault(409)
    }
    const result=await sql.query<ShiftRow>(`INSERT INTO operations_core.shift_revision(organization_id,schedule_id,revision,employee_id,site_id,timezone,starts_at,ends_at,planned_breaks,cancelled,created_by)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11) RETURNING ${columns}`,[org,scheduleId,(current?.revision??0)+1,employeeId,siteId,cancel?current!.timezone:tz,span.startsAt,span.endsAt,JSON.stringify(span.breaks),cancel,ctx.subject])
    await audit(sql,org,ctx.subject,scheduleId)
    return view(result.rows[0])
   })
   return apiSuccess(data,create?201:200)
  }catch(error){if(error&&typeof error==='object'&&'code'in error&&error.code==='23505')return apiError(409);return mapApiError(error)}
 }
}
