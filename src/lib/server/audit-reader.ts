import {ACTIONS,type Action} from '../core/authorization'
import {ApiFault,apiError,apiSuccess,authorizedApi,mapApiError,validId,type ApiDependencies} from './core-api'
type Outcome='allowed'|'denied'
type Cursor={occurredAt:string;id:string}
type AuditQuery={limit:number;action?:Action;outcome?:Outcome;resourceType?:string;from?:string;to?:string;cursor?:Cursor}
function timestamp(value:string):boolean{
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/.test(value)&& !value.startsWith('0000') && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,19)===value.slice(0,19)
}
function normalized(value:string):string{
 const fractional=value.includes('.')?value.split('.')[1].slice(0,-1):''
 return value.slice(0,19)+'.'+fractional.padEnd(6,'0')+'Z'
}
function decodeCursor(value:string):Cursor{
  if(value.length>512||!/^[A-Za-z0-9_-]+$/.test(value))throw new ApiFault(400)
  try{
    const bytes=Buffer.from(value,'base64url')
    if(bytes.toString('base64url')!==value)throw new Error()
    const parsed=JSON.parse(bytes.toString('utf8')) as Cursor
    if(!parsed||Object.keys(parsed).length!==2||typeof parsed.id!=='string'||!validId(parsed.id)||typeof parsed.occurredAt!=='string'||!timestamp(parsed.occurredAt))throw new Error()
    return parsed
  }catch{throw new ApiFault(400)}
}
function encodeCursor(cursor:Cursor){return Buffer.from(JSON.stringify(cursor),'utf8').toString('base64url')}
function auditQuery(request:Request):AuditQuery{
 const params=new URL(request.url).searchParams
 const allowed=['limit','action','outcome','resourceType','from','to','cursor']
 for(const key of params.keys())if(!allowed.includes(key)||params.getAll(key).length!==1)throw new ApiFault(400)
 const limit=params.get('limit')??'25'
 if(!/^\d{1,3}$/.test(limit)||Number(limit)<1||Number(limit)>100)throw new ApiFault(400)
 const q:AuditQuery={limit:Number(limit)}
 const action=params.get('action'),outcome=params.get('outcome'),resourceType=params.get('resourceType'),from=params.get('from'),to=params.get('to'),cursor=params.get('cursor')
 if(action!==null){if(!ACTIONS.includes(action as Action))throw new ApiFault(400);q.action=action as Action}
 if(outcome!==null){if(!['allowed','denied'].includes(outcome))throw new ApiFault(400);q.outcome=outcome as Outcome}
 if(resourceType!==null){if(!validId(resourceType))throw new ApiFault(400);q.resourceType=resourceType}
 if(from!==null){if(!timestamp(from))throw new ApiFault(400);q.from=from}
 if(to!==null){if(!timestamp(to))throw new ApiFault(400);q.to=to}
 if(q.from&&q.to&&normalized(q.from)>=normalized(q.to))throw new ApiFault(400)
 if(cursor!==null)q.cursor=decodeCursor(cursor)
 return q
}
type Row={id:string;actor_subject:string;action:Action;resource_type:string;resource_id:string;outcome:Outcome;occurred_at:string;correlation_id:string}
export function createAuditHandler(deps:ApiDependencies){
 return async(request:Request):Promise<Response>=>{
  if(request.method!=='GET')return apiError(405)
  try{
   const q=auditQuery(request)
   const data=await authorizedApi(request,{action:'audit:read'},deps,async(sql,ctx)=>{
    const params:unknown[]=[ctx.organizationId]
    const predicates=['organization_id=$1']
    const add=(value:unknown)=>{params.push(value);return '$'+params.length}
    if(q.action)predicates.push('action='+add(q.action))
    if(q.outcome)predicates.push('outcome='+add(q.outcome))
    if(q.resourceType)predicates.push('resource_type='+add(q.resourceType))
    if(q.from)predicates.push('occurred_at>='+add(q.from)+'::timestamptz')
    if(q.to)predicates.push('occurred_at<'+add(q.to)+'::timestamptz')
    if(q.cursor)predicates.push('(occurred_at,id)<('+add(q.cursor.occurredAt)+'::timestamptz,'+add(q.cursor.id)+')')
    // Preserve microseconds for the next cursor; JS Date truncates them.
    const {rows}=await sql.query<Row>(`SELECT id,actor_subject,action,resource_type,resource_id,outcome,
      to_char(occurred_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS occurred_at,correlation_id
      FROM operations_core.audit_event e WHERE ${predicates.join(' AND ')}
      ORDER BY e.occurred_at DESC,e.id DESC LIMIT ${add(q.limit+1)}`,params)
    const page=rows.slice(0,q.limit),last=page.at(-1)
    return {events:page.map(row=>({id:row.id,actorSubject:row.actor_subject,action:row.action,resourceType:row.resource_type,
      resourceId:row.resource_id,outcome:row.outcome,occurredAt:row.occurred_at,correlationId:row.correlation_id})),
      nextCursor:rows.length>q.limit&&last?encodeCursor({id:last.id,occurredAt:last.occurred_at}):null}
   })
   return apiSuccess(data)
  }catch(error){return mapApiError(error)}
 }
}
