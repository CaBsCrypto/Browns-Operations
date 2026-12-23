// Optional, explicitly local and disposable native QA harness. No production DSN.
// "pg" is a separately installed test-only dependency; never added to runtime package.
import {createRequire} from 'node:module'
import {randomBytes} from 'node:crypto'
import {resolve} from 'node:path'
import type {TenantPool,SqlResult} from '../src/lib/server/tenant-transaction'
type Client={
 query<T>(sql:string,params?:readonly unknown[]):Promise<SqlResult<T>>
 release(destroy?:boolean):void
}
type PgPool={connect():Promise<Client>;query<T>(sql:string,params?:readonly unknown[]):Promise<SqlResult<T>>;end():Promise<void>}
type PoolConstructor=new (options:Record<string,unknown>)=>PgPool
export type NativeFixture={pool:TenantPool;close:()=>Promise<void>;beginRace:()=>void;endRace:()=>number}
export async function startNativeFixture(migrations:readonly string[],seed:string,beforeQuery:(sql:string)=>void):Promise<NativeFixture>{
 if(process.env.BROWNS_NATIVE_QA!=='1')throw Error('Native QA not explicitly enabled')
 const url=new URL(process.env.BROWNS_NATIVE_QA_URL??'')
 if(url.protocol!=='postgresql:'||url.hostname!=='127.0.0.1'||url.port!=='5432'||url.pathname!=='/browns_native_qa'||url.username!=='postgres'||!url.password||url.search||url.hash)throw Error('Only a disposable localhost browns_native_qa database allowed')
 const driver=process.env.BROWNS_NATIVE_QA_DRIVER
 if(!driver)throw Error('Separate test-only pg driver path required')
 const requireDriver=createRequire(resolve(driver,'package.json'))
 const {Pool}=requireDriver('pg') as {Pool:PoolConstructor}
 const admin=new Pool({connectionString:url.toString(),max:1,connectionTimeoutMillis:5000,statement_timeout:15000})
 let runtime:PgPool|undefined
 try{
  // Never DROP/TRUNCATE or reuse an existing schema or role.
  const check=(await admin.query<{schema_exists:boolean;role_exists:boolean}>(`SELECT EXISTS(SELECT 1 FROM pg_namespace WHERE nspname='operations_core') AS schema_exists,
   EXISTS(SELECT 1 FROM pg_roles WHERE rolname='commercial_qa') AS role_exists`)).rows[0]
  if(check.schema_exists||check.role_exists)throw Error('Expected fresh disposable service, not an existing database')
  const version=(await admin.query<{server_version:string}>('SHOW server_version')).rows[0].server_version
  console.log('Native QA PostgreSQL:',version)
  for(const ddl of migrations)await admin.query(ddl)
  const password=randomBytes(24).toString('hex')
  const roleSql=seed.replace('CREATE ROLE commercial_qa NOLOGIN NOSUPERUSER NOBYPASSRLS;',`CREATE ROLE commercial_qa LOGIN PASSWORD '${password}' NOSUPERUSER NOBYPASSRLS;`).replace('SET ROLE commercial_qa;','')
  if(roleSql===seed||roleSql.includes('SET ROLE commercial_qa'))throw Error('Unexpected fixture seed')
  await admin.query(roleSql)
  const runtimeUrl=new URL(url);runtimeUrl.username='commercial_qa';runtimeUrl.password=password
  runtime=new Pool({connectionString:runtimeUrl.toString(),max:4,connectionTimeoutMillis:5000,statement_timeout:15000,application_name:'browns_native_qa'})
  // Two independent backend PIDs must reach the position guard at the same time.
  let race:{pids:Set<number>;release:()=>void;ready:Promise<void>;timer:ReturnType<typeof setTimeout>}|null=null
  const fixture:NativeFixture={
   pool:{connect:async()=>{
    const client=await runtime!.connect()
    try{
     const pid=(await client.query<{pid:number}>('SELECT pg_backend_pid() AS pid')).rows[0].pid
     return {query:async<T>(sql:string,params?:readonly unknown[])=>{
      beforeQuery(sql)
      if(race&&sql.includes('INSERT INTO operations_core.inventory_position_guard')){
       race.pids.add(pid);if(race.pids.size===2)race.release();await race.ready
      }
      return client.query<T>(sql,params)
     },release:async(discard:boolean)=>{client.release(discard)}}
    }catch(e){client.release(true);throw e}
   }},
   beginRace:()=>{
    if(race)throw Error('Race already active')
    let release!:()=>void,reject!: (e:Error)=>void
    const ready=new Promise<void>((yes,no)=>{release=yes;reject=no})
    const timer=setTimeout(()=>reject(Error('Two native connections did not reach position guard')),5000)
    race={pids:new Set(),release,ready,timer}
   },
   endRace:()=>{if(!race)throw Error('No race');clearTimeout(race.timer);const count=race.pids.size;race=null;return count},
   close:async()=>{if(race)clearTimeout(race.timer);await runtime!.end();await admin.end()}
  }
  return fixture
 }catch(e){await runtime?.end();await admin.end();throw e}
}
