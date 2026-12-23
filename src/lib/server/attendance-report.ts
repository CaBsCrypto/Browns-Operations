import {ApiFault,apiError,apiSuccess,authorizedApi,mapApiError,validId,type ApiDependencies} from './core-api'
import type {MarkAction} from './people-attendance'
type ReportRow={id:string;employee_id:string;employee_code:string;display_name:string;sequence:number;action:MarkAction;source:string;terminal_id:string|null;
 claimed_device_at:Date|string|null;received_at:Date|string;synchronized_at:Date|string|null;approved_at:Date|string|null;correction_id:string|null;pending_count:number;rejected_count:number}
const iso=(v:Date|string|null)=>v===null?null:new Date(v).toISOString()
function time(value:string|null):string{
 if(!value||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)||!Number.isFinite(Date.parse(value))||
 new Date(value).toISOString().slice(0,19)!==value.slice(0,19))throw new ApiFault(400)
 return new Date(value).toISOString()
}
function csvCell(value:unknown):string{
 let text=value===null||value===undefined?'':String(value)
 // Spreadsheet formula safety: also catch leading whitespace before formula
 // characters and control characters. Quoting alone is not sufficient.
 if(/^[\s\u0000-\u001f]*[=+\-@]/.test(text)||/^[\t\r\n]/.test(text))text="'"+text
 return '"'+text.replaceAll('"','""')+'"'
}
const fields=['eventId','employeeId','employeeCode','displayName','sequence','action','source','terminalId','claimedDeviceAt','receivedAt','synchronizedAt','approvedProposedAt','correctionId','reportTime','pendingCorrections','rejectedCorrections'] as const
type View=Record<typeof fields[number],string|number|null>
function view(row:ReportRow):View{
 const received=iso(row.received_at),approved=iso(row.approved_at)
 return {eventId:row.id,employeeId:row.employee_id,employeeCode:row.employee_code,displayName:row.display_name,sequence:row.sequence,action:row.action,source:row.source,terminalId:row.terminal_id,
 claimedDeviceAt:iso(row.claimed_device_at),receivedAt:received,synchronizedAt:iso(row.synchronized_at),approvedProposedAt:approved,correctionId:row.correction_id,
 reportTime:approved??received,pendingCorrections:Number(row.pending_count),rejectedCorrections:Number(row.rejected_count)}
}
export function createAttendanceReportHandler(deps:ApiDependencies){
 return async(request:Request):Promise<Response>=>{
  if(request.method!=='GET')return apiError(405)
  try{
   const q=new URL(request.url).searchParams
   for(const key of q.keys())if(!['mode','siteId','employeeId','from','to','format'].includes(key)||q.getAll(key).length!==1)throw new ApiFault(400)
   const mode=q.get('mode'),siteId=q.get('siteId'),employeeId=q.get('employeeId'),format=q.get('format')??'json'
   if((mode!=='review'&&mode!=='self')||!siteId||!validId(siteId)||(employeeId!==null&&!validId(employeeId))||(mode==='self'&&employeeId!==null)||!['json','csv'].includes(format))throw new ApiFault(400)
   const from=time(q.get('from')),to=time(q.get('to'))
   if(from>=to||Date.parse(to)-Date.parse(from)>32*86400_000)throw new ApiFault(400)
   const session=await deps.sessions.readVerifiedSession(request);if(!session)throw new ApiFault(401)
   const intent=mode==='self'?{action:'attendance:self' as const,siteId,targetSubject:session.subject}:{action:'attendance:review' as const,siteId}
   const data=await authorizedApi(request,intent,{...deps,sessions:{readVerifiedSession:async()=>session}},async(sql,ctx)=>{
    const params:unknown[]=[ctx.organizationId,siteId,from,to]
    let scoped=''
    if(mode==='self'){params.push(ctx.membershipId);scoped=' AND e.membership_id=$5'}
    else if(employeeId){params.push(employeeId);scoped=' AND e.id=$5'}
    if(mode==='self'||employeeId){
     const identity=await sql.query('SELECT e.id FROM operations_core.employee e WHERE e.organization_id=$1 AND e.site_id=$2 AND '+(mode==='self'?'e.membership_id':'e.id')+'=$3',[ctx.organizationId,siteId,params[4]])
     if(identity.rows.length!==1)throw new ApiFault(404)
    }
    const rows=(await sql.query<ReportRow>(`SELECT a.id,a.employee_id,e.employee_code,e.display_name,a.sequence,a.action,a.source,a.terminal_id,
      a.claimed_device_at,a.received_at,a.synchronized_at,approved.proposed_at AS approved_at,approved.id AS correction_id,
      (SELECT count(*)::int FROM operations_core.attendance_correction_request r LEFT JOIN operations_core.attendance_correction_decision d ON d.organization_id=r.organization_id AND d.request_id=r.id
       WHERE r.organization_id=a.organization_id AND r.event_id=a.id AND d.decision IS NULL) AS pending_count,
      (SELECT count(*)::int FROM operations_core.attendance_correction_request r JOIN operations_core.attendance_correction_decision d ON d.organization_id=r.organization_id AND d.request_id=r.id
       WHERE r.organization_id=a.organization_id AND r.event_id=a.id AND d.decision='rejected') AS rejected_count
      FROM operations_core.attendance_event a JOIN operations_core.employee e ON e.organization_id=a.organization_id AND e.id=a.employee_id AND e.site_id=a.site_id
      LEFT JOIN LATERAL (
       SELECT r.id,r.proposed_at FROM operations_core.attendance_correction_request r JOIN operations_core.attendance_correction_decision d ON d.organization_id=r.organization_id AND d.request_id=r.id
       WHERE r.organization_id=a.organization_id AND r.event_id=a.id AND d.decision='approved' ORDER BY d.decided_at DESC,r.id DESC LIMIT 1
      ) approved ON true
      WHERE a.organization_id=$1 AND a.site_id=$2 AND a.received_at>=$3 AND a.received_at<$4${scoped}
      ORDER BY a.employee_id,a.sequence LIMIT 5001`,params)).rows
    // Fail rather than emit totals over silently truncated data.
    if(rows.length>5000)throw new ApiFault(413)
    const events=rows.map(view)
    const counts={in:0,break_start:0,break_end:0,out:0}
    for(const row of rows)counts[row.action]++
    return {basis:'server_received_at' as const,siteId,from,to,events,
     counts,total:events.length,approvedCorrections:rows.filter(x=>x.correction_id!==null).length,
     pendingCorrections:rows.reduce((n,x)=>n+Number(x.pending_count),0),rejectedCorrections:rows.reduce((n,x)=>n+Number(x.rejected_count),0)}
   })
   if(format==='json')return apiSuccess(data)
   const csv=[fields.map(csvCell).join(','),...data.events.map(x=>fields.map(k=>csvCell(x[k])).join(','))].join('\r\n')+'\r\n'
   return new Response(csv,{headers:{'content-type':'text/csv; charset=utf-8','content-disposition':'attachment; filename="attendance-report.csv"','cache-control':'no-store','x-content-type-options':'nosniff','x-report-basis':'server_received_at'}})
  }catch(error){return mapApiError(error)}
 }
}
