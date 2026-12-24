// Explicitly optional synthetic native lock harness; no application dependency, no production DSN.
import {createRequire} from 'node:module'
import {randomBytes} from 'node:crypto'
import {resolve} from 'node:path'
import type {TenantPool,SqlResult} from '../src/lib/server/tenant-transaction'
type Client={query<T>(sql:string,params?:readonly unknown[]):Promise<SqlResult<T>>;release(destroy?:boolean):void}
type PgPool={connect():Promise<Client>;query<T>(sql:string,params?:readonly unknown[]):Promise<SqlResult<T>>;end():Promise<void>}
type PoolCtor=new(options:Record<string,unknown>)=>PgPool
const random=()=>randomBytes(12).toString('hex')
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms))
export async function startAtomicNative(){
 if(process.env.BROWNS_ATOMIC_NATIVE!=='1')throw Error('Native atomic QA not opted in')
 const root=process.env.BROWNS_ATOMIC_ROOT,url=new URL(process.env.BROWNS_ATOMIC_URL??''),driver=process.env.BROWNS_NATIVE_QA_DRIVER
 if(!root||!/^\/tmp\/browns-atomic\.[A-Za-z0-9]+$/.test(root)||!driver||url.protocol!=='postgresql:'||url.hostname!=='127.0.0.1'||!/^\d+$/.test(url.port)||url.pathname!=='/postgres'||url.username!=='postgres'||!url.password||url.search||url.hash)throw Error('Only wrapper-owned temporary native QA is allowed')
 const {Pool}=createRequire(resolve(driver,'package.json'))('pg') as {Pool:PoolCtor}
 const bootstrap=new Pool({connectionString:url.toString(),max:1,connectionTimeoutMillis:5000,statement_timeout:15000})
 const database='atomic_'+random(),role='qa_atomic_'+random(),password=randomBytes(24).toString('hex')
 try{
  const actual=(await bootstrap.query<{data_directory:string}>('SHOW data_directory')).rows[0].data_directory
  const version=(await bootstrap.query<{server_version:string}>('SHOW server_version')).rows[0].server_version
  if(actual!==root+'/data'||!version.startsWith('16.'))throw Error('Refusing non-owned cluster or wrong PostgreSQL version')
  await bootstrap.query('CREATE DATABASE '+database)
  console.log('Native atomic PostgreSQL',version)
 }finally{await bootstrap.end()}
 const adminUrl=new URL(url);adminUrl.pathname='/'+database
 const admin=new Pool({connectionString:adminUrl.toString(),max:1,connectionTimeoutMillis:5000,statement_timeout:15000})
 const runtimeUrl=new URL(adminUrl);runtimeUrl.username=role;runtimeUrl.password=password
 const runtime=new Pool({connectionString:runtimeUrl.toString(),max:4,connectionTimeoutMillis:5000,statement_timeout:15000,application_name:'browns_atomic_native_qa'})
 // Only the test fixture's fixed role identifier is replaced. Credentials
 // are generated locally; never logged or embedded in patch.
 const substitute=(sql:string)=>sql.replace(/\bqa_atomic\b/g,role).replace('CREATE ROLE '+role+' NOLOGIN','CREATE ROLE '+role+" LOGIN PASSWORD '"+password+"'")
 type LockTable='qa_passkey.employee'|'operations_core.employee'
 type Race={table:LockTable;firstPid:number|null;secondPid:number|null;locked:Promise<void>;firstLock:()=>void;hold:Promise<void>;release:()=>void}
 let race:Race|null=null
 const pool:TenantPool={connect:async()=>{
  const client=await runtime.connect()
  try{
   const pid=(await client.query<{pid:number}>('SELECT pg_backend_pid() AS pid')).rows[0].pid
   return{query:async<T>(sql:string,params?:readonly unknown[])=>{
    const current=race,lock=!!current&&sql.includes('FROM '+current.table)&&sql.includes('FOR UPDATE')
    if(current&&lock){if(current.firstPid===null)current.firstPid=pid;else if(current.firstPid!==pid)current.secondPid=pid}
    const result=await client.query<T>(sql,params)
    if(current&&lock&&current.firstPid===pid){current.firstLock();await current.hold}
    return result
   },release:async(discard:boolean)=>client.release(discard)}
  }catch(e){client.release(true);throw e}
 }}
 async function racePair<A,B>(first:()=>Promise<A>,second:()=>Promise<B>,table:LockTable='qa_passkey.employee'):Promise<[PromiseSettledResult<A>,PromiseSettledResult<B>]>{
  if(race)throw Error('Race already running')
  let firstLock!:()=>void,release!:()=>void
  const locked=new Promise<void>(r=>{firstLock=r}),hold=new Promise<void>(r=>{release=r})
  const record:Race={table,firstPid:null,secondPid:null,firstLock,release,locked,hold};race=record
  const a=first();a.catch(()=>{})
  let b:Promise<B>|undefined
  try{
   await Promise.race([locked,sleep(5000).then(()=>{throw Error('First native lock not reached')})])
   b=second();b.catch(()=>{})
   let observed=false
   for(let attempt=0;attempt<80;attempt++){
    if(record.secondPid!==null&&record.firstPid!==null){
     const result=(await admin.query<{blocked:boolean}>('SELECT $1::int = ANY(pg_blocking_pids($2::int)) AS blocked',[record.firstPid,record.secondPid])).rows[0]
     if(result.blocked){observed=true;break}
    }
    await sleep(50)
   }
   if(!observed||record.firstPid===record.secondPid)throw Error('No independent backend blocking observed')
   console.log('Native atomic lock observed:',record.table,'holder PID',record.firstPid,'blocked PID',record.secondPid)
  }finally{record.release();race=null}
  if(!b)throw Error('Second request not started')
  return Promise.allSettled([a,b])
 }
 return {
  admin:{exec:async(sql:string)=>{await admin.query(substitute(sql))},query:<T>(sql:string,params?:readonly unknown[])=>admin.query<T>(substitute(sql),params)},
  pool,racePair,close:async()=>{await runtime.end();await admin.end()}
 }
}
