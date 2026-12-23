import {createHash} from 'node:crypto'
import {validId} from './core-api'
export const CONNECTOR_KINDS=['clock','erp','agent'] as const
export type ConnectorKind=typeof CONNECTOR_KINDS[number]
export type ConnectorScope=Readonly<{organizationId:string;siteId:string;connectorId:string;kind:ConnectorKind}>
type Health='healthy'|'temporary'|'fatal'|'timeout'
export type SyntheticHealthAdapter={mode:'synthetic';kind:ConnectorKind;readHealth:(scope:ConnectorScope,signal:AbortSignal)=>Promise<'healthy'|'temporary'|'fatal'>}
export type ProbeResult={result:Health|'unconfigured';attempts:number}
export class ConnectorContractError extends Error {}
// No outbound operations. Only a trusted server-injected synthetic read-only adapter.
// Timeout is terminal: do not overlap a still-running adapter with another retry.
export async function probeAdapter(adapter:SyntheticHealthAdapter|undefined,scope:ConnectorScope,{timeoutMs=500,sleep=async(ms:number)=>{await new Promise<void>(resolve=>setTimeout(resolve,ms))}}={}):Promise<ProbeResult>{
 if(!adapter)return {result:'unconfigured',attempts:0}
 if(adapter.mode!=='synthetic'||adapter.kind!==scope.kind||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>2000)return {result:'fatal',attempts:0}
 for(let attempt=1;attempt<=3;attempt++){
  const abort=new AbortController();let timer:ReturnType<typeof setTimeout>|undefined
  let result:Health
  try{
   const timeout=new Promise<Health>(resolve=>{timer=setTimeout(()=>{resolve('timeout');abort.abort()},timeoutMs)})
   const read=Promise.resolve().then(()=>adapter.readHealth(scope,abort.signal)).then(v=>v==='healthy'||v==='temporary'||v==='fatal'?v:'fatal' as const,()=> 'fatal' as const)
   result=await Promise.race([timeout,read])
  }finally{if(timer)clearTimeout(timer)}
  if(result!=='temporary'||attempt===3)return {result,attempts:attempt}
  await sleep(attempt*25)
 }
 return {result:'fatal',attempts:3}
}
// Candidate mapping only, not an official or confirmed mark. Deliberately excludes
// biometric templates, images, national IDs and supplier payloads.
export function normalizeClockCandidate(scope:ConnectorScope,input:unknown){
 if(scope.kind!=='clock'||!input||typeof input!=='object'||Array.isArray(input))throw new ConnectorContractError('invalid candidate')
 const r=input as Record<string,unknown>,keys=['eventRef','employeeRef','siteId','occurredAt','action']
 if(Object.keys(r).length!==keys.length||Object.keys(r).some(k=>!keys.includes(k))||r.siteId!==scope.siteId)throw new ConnectorContractError('invalid candidate')
 if(typeof r.eventRef!=='string'||!validId(r.eventRef)||typeof r.employeeRef!=='string'||!validId(r.employeeRef)||typeof r.occurredAt!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(r.occurredAt)||!Number.isFinite(Date.parse(r.occurredAt))||new Date(r.occurredAt).toISOString().slice(0,19)!==r.occurredAt.slice(0,19)||!['in','out','break_start','break_end'].includes(r.action as string))throw new ConnectorContractError('invalid candidate')
 return {candidateKey:createHash('sha256').update(JSON.stringify([scope.organizationId,scope.siteId,scope.connectorId,r.eventRef])).digest('hex'),externalEventRef:r.eventRef,externalEmployeeRef:r.employeeRef,occurredAt:new Date(r.occurredAt).toISOString(),action:r.action,requiresReview:true as const,officialAttendance:false as const}
}
