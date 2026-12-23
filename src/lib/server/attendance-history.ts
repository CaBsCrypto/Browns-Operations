import {ApiFault,apiError,apiSuccess,authorizedApi,mapApiError,validId,type ApiDependencies} from './core-api'
import {markView,MARK_COLUMNS,type MarkRow} from './people-attendance'
type HistoryRow=MarkRow&{previous_device_at:Date|string|null}
export type HistoryFlag='device_time_unreported'|'device_clock_skew'|'device_time_regressed'|'sync_time_unavailable'|'sync_clock_regressed'|'sync_delay'
export function historyFlags(row:HistoryRow):HistoryFlag[]{
 const flags:HistoryFlag[]=[]
 const received=new Date(row.received_at).getTime()
 if(row.claimed_device_at===null)flags.push('device_time_unreported')
 else{
  const claimed=new Date(row.claimed_device_at).getTime()
  if(Math.abs(received-claimed)>120_000)flags.push('device_clock_skew')
  if(row.previous_device_at!==null&&claimed<new Date(row.previous_device_at).getTime())flags.push('device_time_regressed')
 }
 if(row.synchronized_at===null)flags.push('sync_time_unavailable')
 else{
  const delta=new Date(row.synchronized_at).getTime()-received
  if(delta<0)flags.push('sync_clock_regressed')
  else if(delta>120_000)flags.push('sync_delay')
 }
 return flags
}
function instant(value:string|null):string{
 if(!value||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)||
  !Number.isFinite(Date.parse(value))||new Date(value).toISOString().slice(0,19)!==value.slice(0,19))throw new ApiFault(400)
 return new Date(value).toISOString()
}
export function createAttendanceHistoryHandler(deps:ApiDependencies){
 return async(request:Request):Promise<Response>=>{
  if(request.method!=='GET')return apiError(405)
  try{
   const q=new URL(request.url).searchParams
   const allowed=['mode','siteId','employeeId','from','to','afterSequence','limit']
   for(const k of q.keys())if(!allowed.includes(k)||q.getAll(k).length!==1)throw new ApiFault(400)
   const mode=q.get('mode'),siteId=q.get('siteId'),employeeId=q.get('employeeId')
   if((mode!=='self'&&mode!=='review')||!siteId||!validId(siteId)||(mode==='review'&&(!employeeId||!validId(employeeId)))||(mode==='self'&&employeeId!==null))throw new ApiFault(400)
   const from=instant(q.get('from')),to=instant(q.get('to'))
   if(from>=to||Date.parse(to)-Date.parse(from)>32*86400_000)throw new ApiFault(400)
   const cursor=q.get('afterSequence')??'0',limit=q.get('limit')??'50'
   if(!/^\d{1,10}$/.test(cursor)||Number(cursor)>2147483647||!/^\d{1,3}$/.test(limit)||Number(limit)<1||Number(limit)>100)throw new ApiFault(400)
   const session=await deps.sessions.readVerifiedSession(request)
   if(!session)throw new ApiFault(401)
   const intent=mode==='self'?{action:'attendance:self' as const,siteId,targetSubject:session.subject}:{action:'attendance:review' as const,siteId}
   const data=await authorizedApi(request,intent,{...deps,sessions:{readVerifiedSession:async()=>session}},async(sql,ctx)=>{
    const employee=(await sql.query<{id:string}>('SELECT id FROM operations_core.employee WHERE organization_id=$1 AND site_id=$2 AND '+(mode==='self'?'membership_id':'id')+'=$3',[ctx.organizationId,siteId,mode==='self'?ctx.membershipId:employeeId])).rows[0]
    if(!employee)throw new ApiFault(404)
    // Compute lag over real stored events before calendar/page filtering.
    // No shift-derived holes are populated with inferred events.
    const rows=(await sql.query<HistoryRow>(`SELECT * FROM (
      SELECT ${MARK_COLUMNS},lag(claimed_device_at) OVER(ORDER BY sequence) AS previous_device_at
      FROM operations_core.attendance_event WHERE organization_id=$1 AND employee_id=$2 AND site_id=$3
    ) h WHERE received_at>=$4 AND received_at<$5 AND sequence>$6 ORDER BY sequence LIMIT $7`,
    [ctx.organizationId,employee.id,siteId,from,to,Number(cursor),Number(limit)+1])).rows
    const page=rows.slice(0,Number(limit))
    return {employeeId:employee.id,events:page.map(row=>({...markView(row),
      synchronization:row.synchronized_at===null?'persisted_timestamp_unknown':'synchronized',flags:historyFlags(row)})),
      nextAfterSequence:rows.length>page.length?page.at(-1)?.sequence??null:null}
   })
   return apiSuccess(data)
  }catch(error){return mapApiError(error)}
 }
}
