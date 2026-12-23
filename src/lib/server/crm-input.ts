import {randomUUID} from 'node:crypto'
import {ApiFault,apiError,mapApiError} from './core-api'
import type {SqlExecutor} from './tenant-transaction'
import type {Action} from '../core/authorization'
export function requireSameOrigin(request:Request,configured:string){
 let origin:string;try{origin=new URL(configured).origin}catch{throw new ApiFault(503)}
 if(!origin.startsWith('https://')||request.headers.get('origin')!==origin||request.headers.get('sec-fetch-site')==='cross-site')throw new ApiFault(403)
}
export function exactFields(input:Record<string,unknown>,allowed:readonly string[]){
 if(Object.keys(input).length!==allowed.length||Object.keys(input).some(k=>!allowed.includes(k)))throw new ApiFault(400)
}
export function plainText(value:unknown,max=120,min=1):string{
 if(typeof value!=='string'||value.trim().length<min||value.trim().length>max||/[\u0000-\u001f\u007f]/.test(value))throw new ApiFault(400)
 return value.trim()
}
export function normalizedKey(value:string){return value.normalize('NFKC').toLocaleLowerCase('en-US').replace(/\s+/g,' ').trim()}
export async function auditDomain(sql:SqlExecutor,org:string,actor:string,action:Action,resourceType:string,id:string){
 await sql.query(`INSERT INTO operations_core.audit_event(organization_id,id,actor_subject,action,resource_type,resource_id,outcome,occurred_at,correlation_id)
 VALUES($1,$2,$3,$4,$5,$6,'allowed',now(),$7)`,[org,randomUUID(),actor,action,resourceType,id,randomUUID()])
}
export function domainFault(error:unknown){return error&&typeof error==='object'&&'code'in error&&error.code==='23505'?apiError(409):mapApiError(error)}
