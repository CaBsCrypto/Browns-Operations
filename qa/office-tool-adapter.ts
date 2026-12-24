// In-process MCP-shaped QA adapter only. No SDK/transport/initialize handshake,
// real account/session provider, HTTP server, or public tool registration.
import {OFFICE_STATIONS,readOfficeQaCapabilities,readOfficeQaProjection,type OfficeStation} from './office-station-projection'
import type {TenantPool} from '../src/lib/server/tenant-transaction'
import type {VerifiedSession} from '../src/lib/server/session-context'
import {civilDate} from '../src/lib/server/finance-documents'

const TOOL='office_read_station'
type Scope=Readonly<{session:VerifiedSession;siteId:string}>
type LabDeps={mode:'synthetic-qa';pool:TenantPool;resolveScope:()=>Promise<Scope|null>;clock:()=>Date}
type RpcId=number|string|null
type RecordValue=Record<string,unknown>
const plain=(x:unknown):x is RecordValue=>!!x&&typeof x==='object'&&(Object.getPrototypeOf(x)===Object.prototype||Object.getPrototypeOf(x)===null)
function exact(x:unknown,keys:readonly string[]):x is RecordValue{
 return plain(x)&&Reflect.ownKeys(x).length===keys.length&&keys.every(k=>Object.prototype.hasOwnProperty.call(x,k)&&Object.getOwnPropertyDescriptor(x,k)?.get===undefined&&Object.getOwnPropertyDescriptor(x,k)?.set===undefined)
}
// The resolver is trusted server code returning a plain data record, not an
// untrusted JavaScript object boundary. Freeze primitive copies before SQL awaits.
function bindScope(value:unknown):Scope{
 if(!exact(value,['session','siteId'])||!exact(value.session,['subject','activeOrganizationId','expiresAt','revoked']))throw Error('Unavailable')
 const {subject,activeOrganizationId,expiresAt,revoked}=value.session
 const {siteId}=value
 if(typeof subject!=='string'||!subject.trim()||typeof activeOrganizationId!=='string'||!activeOrganizationId.trim()||
    typeof expiresAt!=='string'||!Number.isFinite(Date.parse(expiresAt))||typeof revoked!=='boolean'||
    typeof siteId!=='string'||!siteId.trim())throw Error('Unavailable')
 return Object.freeze({siteId,session:Object.freeze({subject,activeOrganizationId,expiresAt,revoked})})
}
function rpcId(value:unknown):value is Exclude<RpcId,null>{
 return typeof value==='number'?Number.isSafeInteger(value)&&value>=0:typeof value==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(value)&&!(/\s/.test(value))
}
const rpc=(id:RpcId,result:unknown)=>({jsonrpc:'2.0' as const,id,result})
const rpcError=(id:RpcId,code:number,message:string)=>({jsonrpc:'2.0' as const,id,error:{code,message}})
const unavailable='Office QA data unavailable.'
function executionError(id:RpcId){return rpc(id,{isError:true,content:[{type:'text',text:unavailable}]})}
function tool(stations:readonly OfficeStation[]){
 const allowed=stations.length===OFFICE_STATIONS.length?[...stations,'all']:stations
 return {name:TOOL,description:'Read fictional QA office station aggregates for the session-bound site; civil-date range at most 366 days. No changes or individual records.',
  inputSchema:{type:'object',additionalProperties:false,required:['station','from','to'],properties:{station:{type:'string',enum:allowed},from:{type:'string',format:'date'},to:{type:'string',format:'date'}}},
  annotations:{readOnlyHint:true,destructiveHint:false}}
}
/**
 * Accepts a parsed, plain MCP-shaped message for two reviewable operations.
 * Scope is resolved fresh by the server for each call; the resolver receives
 * no caller input. No request result or capabilities are cached. This is not
 * a transport endpoint or MCP compliance claim.
 */
export function createOfficeQaToolAdapter(deps:LabDeps){
 if(deps.mode!=='synthetic-qa')throw Error('Office QA adapter disabled')
 return async function handle(message:unknown){
  let id:RpcId=null
  try{
   if(!exact(message,['jsonrpc','id','method','params'])||message.jsonrpc!=='2.0'||!rpcId(message.id)||typeof message.method!=='string')return rpcError(null,-32600,'Invalid request')
   id=message.id
   if(message.method!=='tools/list'&&message.method!=='tools/call')return rpcError(id,-32601,'Method not found')
   if(message.method==='tools/list'){
    if(!exact(message.params,[]))return rpcError(id,-32602,'Invalid parameters')
    try{
     const scope=bindScope(await deps.resolveScope())
     const capabilities=await readOfficeQaCapabilities(deps.pool,scope.session,scope.siteId,deps.clock)
     return rpc(id,{tools:[tool(capabilities.map(c=>c.station))]})
    }catch{return rpcError(id,-32000,'Office QA unavailable')}
   }
   if(!exact(message.params,['name','arguments'])||message.params.name!==TOOL||!exact(message.params.arguments,['station','from','to']))return rpcError(id,-32602,'Invalid parameters')
   const {station,from:rawFrom,to:rawTo}=message.params.arguments
   if(typeof station!=='string'||(station!=='all'&&!OFFICE_STATIONS.includes(station as OfficeStation))||typeof rawFrom!=='string'||typeof rawTo!=='string')return rpcError(id,-32602,'Invalid parameters')
   let from:string,to:string
   try{from=civilDate(rawFrom);to=civilDate(rawTo);if(to<from||Date.parse(to)-Date.parse(from)>366*86400000)throw Error('Range')}catch{return rpcError(id,-32602,'Invalid parameters')}
   try{
    const scope=bindScope(await deps.resolveScope())
    const projection=await readOfficeQaProjection(deps.pool,scope.session,{siteId:scope.siteId,station:station as OfficeStation|'all',from,to},deps.clock)
    // Bound site is not returned, and no role/subject/organization identity is exposed.
    const result={source:projection.source,from:projection.from,to:projection.to,capabilities:projection.capabilities,stations:projection.stations,basis:projection.basis}
    return rpc(id,{isError:false,structuredContent:result,content:[{type:'text',text:JSON.stringify(result)}]})
   }catch{return executionError(id)}
  }catch{return rpcError(id,-32600,'Invalid request')}
 }
}
