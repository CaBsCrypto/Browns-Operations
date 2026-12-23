// @vitest-environment node
import {it,expect} from 'vitest'
import {createRequire} from 'node:module'
import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync,realpathSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {createManagementHandler} from '../../lib/server/management-kpis'
import {createManagementAlertsHandler,createApprovalQueueHandler} from '../../lib/server/management-alerts'

const hash=(o:unknown)=>createHash('sha256').update(JSON.stringify(o)).digest('hex')
it.skipIf(process.env.BROWNS_NATIVE_RECOVERY!=='1')('native cold-cluster source/restored fingerprint + handler and tenant isolation',async()=>{
 const url=new URL(process.env.BROWNS_NATIVE_QA_URL??'')
 if(url.protocol!=='postgresql:'||url.hostname!=='127.0.0.1'||url.port!=='5432'||url.pathname!=='/browns_native_qa'||url.username!=='postgres'||!url.password||url.search||url.hash)throw Error('Disposable localhost fixture required')
 const stage=process.env.BROWNS_RECOVERY_STAGE
 if(stage!=='source'&&stage!=='restored')throw Error('Explicit recovery stage required')
 const root=realpathSync(process.env.BROWNS_RECOVERY_ROOT??'')
 if(!/^\/tmp\/browns-recovery\.[A-Za-z0-9]+$/.test(root))throw Error('Expected wrapper-owned temporary root')
 const driver=process.env.BROWNS_NATIVE_QA_DRIVER
 if(!driver)throw Error('Separate QA driver required')
 const {Pool}=createRequire(resolve(driver,'package.json'))('pg')
 const runtimePassword=process.env.BROWNS_RUNTIME_QA_PASSWORD
 if(!runtimePassword||!/^[a-f0-9]{48}$/.test(runtimePassword))throw Error('Random temporary runtime credential required')
 const admin=new Pool({connectionString:url.toString(),max:1})
 url.username='commercial_qa';url.password=runtimePassword
 const runtime=new Pool({connectionString:url.toString(),max:2})
 const fingerprintPath=join(root,'fingerprint.json')
 try {
  const server=(await admin.query("SHOW data_directory")).rows[0].data_directory
  expect(realpathSync(server)).toBe(join(root,stage))
  const schemas=(await admin.query("SELECT c.relname,c.relkind,c.relrowsecurity,c.relforcerowsecurity,c.reloptions FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='operations_core' AND c.relkind IN ('r','p','v','m') ORDER BY c.relname")).rows
  const tables=schemas.filter((s:any)=>['r','p'].includes(s.relkind));expect(tables.length).toBeGreaterThan(40)
  expect(schemas.every((s:any)=>s.relkind==='v'?s.reloptions?.includes('security_invoker=true'):s.relkind!=='m'&&s.relrowsecurity&&s.relforcerowsecurity)).toBe(true)
  const fingerprints:Record<string,unknown>={}
  for(const t of tables){expect(t.relname).toMatch(/^[a-z_]+$/);const rows=(await admin.query('SELECT to_jsonb(x)::text AS payload FROM operations_core."'+t.relname+'" x ORDER BY 1')).rows; fingerprints[t.relname]={count:rows.length,hash:hash(rows)}}
  const grants=(await admin.query("SELECT table_name,privilege_type FROM information_schema.role_table_grants WHERE table_schema='operations_core' AND grantee='commercial_qa' ORDER BY 1,2")).rows
  const role=(await admin.query("SELECT rolname,rolsuper,rolbypassrls,rolcreaterole,rolcreatedb,rolreplication,rolcanlogin FROM pg_roles WHERE rolname='commercial_qa'")).rows
  expect(role).toMatchObject([{rolsuper:false,rolbypassrls:false,rolcanlogin:true}])
  const pool={connect:async()=>{const c=await runtime.connect();return {query:async(q:string,p?:readonly unknown[])=>c.query(q,p),release:async(d:boolean)=>c.release(d)}}}
  const invoke=async(factory:any,subject='manager',org='a',query='',status=200)=>{const handler=factory({pool,sessions:{readVerifiedSession:async()=>({subject,activeOrganizationId:org,expiresAt:'2026-12-23T10:00Z',revoked:false})},now:()=>new Date('2026-12-23T06:00Z'),allowedOrigin:'https://qa.invalid'});const r=await handler(new Request('https://qa.invalid/flow?siteId='+(org==='a'?'sa':'sb')+'&'+query,{headers:{origin:'https://qa.invalid'}}));expect(r.status).toBe(status);return (await r.json()).data}
  const q='from=2026-12-23&to=2026-12-23';const kpi=await invoke(createManagementHandler,'manager','a',q)
  const queue=await invoke(createApprovalQueueHandler);const alerts=await invoke(createManagementAlertsHandler)
  const other=await invoke(createManagementHandler,'manager-b','b',q);expect(other.finance).toEqual([]);expect(Object.values(other.operational).every(n=>n===0)).toBe(true)
  await invoke(createManagementHandler,'seller','a',q,404)
  expect((await runtime.query('SELECT source_id FROM operations_core.inventory_kardex')).rows).toEqual([])
  expect((await runtime.query('SELECT id FROM operations_core.inventory_active_reservation')).rows).toEqual([])
  expect((await runtime.query('SELECT id FROM operations_core.attendance_event')).rows).toEqual([])
  const fingerprint={schemas,grants,role,fingerprints,handlers:{kpi:hash(kpi),queue:hash(queue),alerts:hash(alerts),other:hash(other)}}
  if(stage==='source')writeFileSync(fingerprintPath,JSON.stringify(fingerprint),{mode:0o600,flag:'wx'})
  else expect(fingerprint).toEqual(JSON.parse(readFileSync(fingerprintPath,'utf8')))
  const audit=fingerprints['audit_event'] as {count:number};expect(audit.count).toBeGreaterThan(0)
  console.log('RECOVERY '+process.env.BROWNS_RECOVERY_STAGE+': '+tables.length+' table hashes + '+schemas.length+' relation RLS/view definitions; '+audit.count+' audit rows; '+grants.length+' runtime grants; KPI, approval queue, alerts and tenant authorization verified.')
 }finally{await runtime.end();await admin.end()}
},30000)
