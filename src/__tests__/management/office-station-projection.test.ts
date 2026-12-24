// @vitest-environment node
import {PGlite} from '@electric-sql/pglite'
import {readFileSync,readdirSync} from 'node:fs'
import {it,expect} from 'vitest'
import {readOfficeQaProjection,OFFICE_STATIONS} from '../../../qa/office-station-projection'
import {createOfficeQaToolAdapter} from '../../../qa/office-tool-adapter'
import {createPeopleDirectoryHandler} from '../../lib/server/people-directory'
import {createAttendanceHandler} from '../../lib/server/people-attendance'
import {createPipelineHandler} from '../../lib/server/crm-pipeline'
import {createQuoteHandler} from '../../lib/server/crm-quotes'
import {createQuoteAcceptanceHandler} from '../../lib/server/quote-acceptance'
import {createPurchaseHandler} from '../../lib/server/inventory-purchases'
import {createReservationHandler} from '../../lib/server/inventory-reservation'
import {createShipmentHandler} from '../../lib/server/logistics-shipment'
import {createDeliveryHandler} from '../../lib/server/logistics-delivery'
import {createReceivablesHandler} from '../../lib/server/finance-documents'
import {createPayablesHandler} from '../../lib/server/finance-payables'
import {createCashHandler} from '../../lib/server/finance-cash'
import {createManagementHandler} from '../../lib/server/management-kpis'
import type {ApiDependencies} from '../../lib/server/core-api'
import type {TenantPool} from '../../lib/server/tenant-transaction'
const now=new Date('2026-12-23T12:00:00Z'),clock=()=>now,date='2026-12-23',origin='https://office-qa.invalid'
const session=(subject:string,org='qa')=>({subject,activeOrganizationId:org,expiresAt:'2026-12-23T13:00:00Z',revoked:false})
const roles={owner:'owner',admin:'admin',hr:'hr',seller:'sales',manager:'manager',warehouse:'warehouse',operator:'operations',finance:'finance',security:'security',employee:'employee',support:'support'} as const
async function fixture(){
 const db=new PGlite()
 try{
  for(const f of readdirSync('db/migrations').filter(f=>f.endsWith('.sql')).sort())await db.exec(readFileSync('db/migrations/'+f,'utf8'))
  await db.exec(`CREATE ROLE office_qa NOLOGIN NOSUPERUSER NOBYPASSRLS;
   GRANT USAGE ON SCHEMA operations_core TO office_qa;
   GRANT SELECT ON ALL TABLES IN SCHEMA operations_core TO office_qa;
   GRANT UPDATE ON operations_core.organization,operations_core.site,operations_core.membership,operations_core.employee,operations_core.crm_account,operations_core.crm_contact,operations_core.crm_opportunity,operations_core.work_order TO office_qa;
   GRANT INSERT ON operations_core.employee,operations_core.attendance_event,operations_core.audit_event,operations_core.crm_opportunity,operations_core.crm_opportunity_history,
   operations_core.crm_quote,operations_core.crm_quote_version,operations_core.crm_quote_line,operations_core.work_order,operations_core.quote_acceptance,operations_core.work_order_history,
   operations_core.inventory_purchase,operations_core.inventory_purchase_line,operations_core.inventory_receipt,operations_core.inventory_reservation,operations_core.inventory_reservation_release,
   operations_core.logistics_shipment,operations_core.logistics_shipment_event,operations_core.logistics_delivery_event,operations_core.finance_document,operations_core.finance_payable_decision,operations_core.finance_cash_movement TO office_qa;
   GRANT INSERT,UPDATE ON operations_core.inventory_purchase_guard,operations_core.inventory_position_guard TO office_qa;
   INSERT INTO operations_core.organization(id,name) VALUES ('qa','Fictional office A'),('other','Fictional office B');
   INSERT INTO operations_core.site(organization_id,id,name) VALUES ('qa','sa','Synthetic A'),('qa','sa2','Synthetic empty A2'),('other','sb','Synthetic B');
   INSERT INTO operations_core.crm_account(organization_id,id,site_id,name,name_key) VALUES ('qa','account','sa','Fictional office customer','fictional office customer');
   INSERT INTO operations_core.inventory_item(organization_id,id,site_id,sku,sku_key,name,unit,created_by) VALUES ('qa','qa-item','sa','QA-ITEM','qa-item','Fictional product','piece','warehouse');
   INSERT INTO operations_core.inventory_warehouse(organization_id,id,site_id,code,code_key,name,created_by) VALUES ('qa','qa-warehouse','sa','QA-W','qa-w','Fictional warehouse','warehouse');
   INSERT INTO operations_core.inventory_location(organization_id,id,site_id,warehouse_id,code,code_key,name,created_by) VALUES ('qa','qa-location','sa','qa-warehouse','QA-L','qa-l','Fictional location','warehouse');
   INSERT INTO operations_core.membership(organization_id,id,subject,role,organization_wide) VALUES ('other','other-admin-member','other-admin','admin',true),('qa','expired','expired','sales',true),('qa','inactive','inactive','hr',true),('qa','expiring','expiring','sales',true);
   UPDATE operations_core.membership SET expires_at='2026-12-22T00:00:00Z' WHERE id='expired'; UPDATE operations_core.membership SET active=false WHERE id='inactive'; UPDATE operations_core.membership SET expires_at='2026-12-23T12:00:01Z' WHERE id='expiring';
   INSERT INTO operations_core.employee(organization_id,id,site_id,employee_code,display_name) VALUES ('other','other-person','sb','OTHER','Fictional other secret');`)
  for(const [subject,role] of Object.entries(roles))await db.query('INSERT INTO operations_core.membership(organization_id,id,subject,role,organization_wide,expires_at) VALUES($1,$2,$3,$4,$5,$6)', ['qa',subject+'-member',subject,role,subject!=='seller',subject==='support'?'2026-12-24T00:00:00Z':null])
  await db.exec("INSERT INTO operations_core.membership_site(organization_id,membership_id,site_id) VALUES ('qa','seller-member','sa'); SET ROLE office_qa;")
 }catch(e){await db.close();throw e}
 let tail=Promise.resolve(),poisoned=false
 const queries:string[]=[]
 const pool:TenantPool={connect:async()=>{const previous=tail;let unlock!:()=>void;tail=new Promise(resolve=>{unlock=resolve});await previous
  if(poisoned){unlock();throw Error('Synthetic fixture closed')}
  return {query:<T>(sql:string,params?:readonly unknown[])=>{queries.push(sql);return db.query<T>(sql,params?[...params]:undefined)},release:async discard=>{if(discard)poisoned=true;unlock()}}
 }}
 const deps=(subject:string,org='qa')=>({pool,sessions:{readVerifiedSession:async()=>session(subject,org)},allowedOrigin:origin,now:clock})
 return {pool,deps,queries,close:()=>db.close()}
}
type Factory=(d:ApiDependencies&{allowedOrigin:string})=>(r:Request)=>Promise<Response>
const selection=(station:Parameters<typeof readOfficeQaProjection>[2]['station'],siteId='sa')=>({station,siteId,from:date,to:date})
function readOnlyQueries(queries:readonly string[]){
 // Authorization may lock rows FOR SHARE and set transaction context, but
 // projection never issues domain mutating SQL, even in WITH expressions.
 expect(queries.length).toBeGreaterThan(0)
 expect(queries.every(q=>/^\s*(?:SELECT|WITH|BEGIN|COMMIT|ROLLBACK)\b/i.test(q))).toBe(true)
 expect(queries.some(q=>/\b(?:INSERT\s+INTO|UPDATE\s+operations_core\.|DELETE\s+FROM|MERGE\s+INTO|TRUNCATE\s+TABLE)\b/i.test(q))).toBe(false)
}
it('office role capabilities derive from trusted membership; denied paths do not execute cross-station domain queries',async()=>{
 const f=await fixture()
 try{
  const read=(actor:string,station:Parameters<typeof selection>[0],siteId='sa',org='qa')=>readOfficeQaProjection(f.pool,session(actor,org),selection(station,siteId),clock)
  const allowed={hr:'people',seller:'crm',manager:'work',warehouse:'inventory',operator:'logistics',finance:'finance'} as const
  for(const [actor,station] of Object.entries(allowed)){
   f.queries.length=0
   const result=await read(actor,station)
   readOnlyQueries(f.queries)
   expect(result.capabilities).toEqual([{station,readOnly:true}])
   expect(result.stations).toHaveLength(1);expect(result.stations[0]).toMatchObject({station,state:'empty'})
   const dataQueries=f.queries.filter(q=>/operations_core\.(employee|attendance_event|crm_opportunity|work_order|inventory_kardex|finance_document|logistics_shipment)\b/.test(q))
   expect(dataQueries).toHaveLength(1)
   expect(dataQueries[0]).not.toContain('attendance_event')
   for(const denied of OFFICE_STATIONS.filter(s=>s!==station)){
    f.queries.length=0
    await expect(read(actor,denied)).rejects.toMatchObject({status:404})
    expect(f.queries.some(q=>/operations_core\.(employee|attendance_event|crm_opportunity|work_order|inventory_kardex|finance_document|logistics_shipment)\b/.test(q))).toBe(false)
   }
   await expect(read(actor,'all')).rejects.toMatchObject({status:404})
  }
  for(const actor of ['security','employee','support','inactive','expired','missing'])await expect(read(actor,'people')).rejects.toMatchObject({status:404})
  for(const actor of ['admin','owner']){
   const all=await read(actor,'all')
   expect(all.capabilities.map(x=>x.station)).toEqual(OFFICE_STATIONS)
   expect(all.stations.map(x=>x.state)).toEqual(OFFICE_STATIONS.map(()=> 'empty'))
  }
  await expect(read('seller','crm','sa2')).rejects.toMatchObject({status:404})
  await expect(read('admin','people','sb')).rejects.toMatchObject({status:404})
  await expect(read('other-admin','people','sa','other')).rejects.toMatchObject({status:404})
  expect((await read('other-admin','people','sb','other')).stations[0]).toMatchObject({counts:{active_people:1}})
  await expect(readOfficeQaProjection(f.pool,session('seller'),{...selection('crm'),role:'admin'} as never,clock)).rejects.toMatchObject({status:400})
  await expect(readOfficeQaProjection(f.pool,session('seller'),{...selection('crm'),siteId:null} as never,clock)).rejects.toMatchObject({status:400})
  await expect(readOfficeQaProjection(f.pool,session('admin'),{...selection('all'),from:'2026-12-24'},clock)).rejects.toMatchObject({status:400})
  f.queries.length=0
  const selectedAdmin=await read('admin','finance')
  readOnlyQueries(f.queries)
  expect(selectedAdmin.capabilities.map(x=>x.station)).toEqual(OFFICE_STATIONS)
  expect(selectedAdmin.stations.map(x=>x.station)).toEqual(['finance'])
  expect(f.queries.filter(q=>/operations_core\.(employee|attendance_event|crm_opportunity|work_order|inventory_kardex|finance_document|logistics_shipment)\b/.test(q))).toHaveLength(1)
  await expect(readOfficeQaProjection(f.pool,{...session('admin'),revoked:true},selection('all'),clock)).rejects.toThrow()
  // A current member loses authorization after the allowed aggregate has run
  // but before commit/return. Transaction deadline must suppress output.
  f.queries.length=0
  const expiringClock=()=>f.queries.some(q=>q.includes('FROM operations_core.crm_opportunity WHERE'))?new Date(now.getTime()+2000):now
  await expect(readOfficeQaProjection(f.pool,session('expiring'),selection('crm'),expiringClock)).rejects.toMatchObject({code:'AUTHORIZATION_EXPIRED'})
  expect(f.queries.some(q=>q==='ROLLBACK')).toBe(true)
  readOnlyQueries(f.queries)
 }finally{await f.close()}
},30000)
it('actual domain writes update each station in same disposable SQL; admin counts agree with management but never expose person/attendance details',async()=>{
 const f=await fixture()
 const call=async(factory:Factory,actor:string,query='',method='GET',body?:unknown,status=200,headers:Record<string,string>={},siteId='sa')=>{
  const r=await factory(f.deps(actor))(new Request(origin+'/domain?siteId='+siteId+query,{method,headers:{origin,'content-type':'application/json',...headers},...(body!==undefined?{body:JSON.stringify(body)}:{})}))
  expect(r.status).toBe(status);return (await r.json()).data
 }
 const read=async(actor:string,station:Parameters<typeof selection>[0],siteId='sa')=>{
  f.queries.length=0
  const result=await readOfficeQaProjection(f.pool,session(actor),selection(station,siteId),clock)
  readOnlyQueries(f.queries)
  return result
 }
 try{
  const person=await call(createPeopleDirectoryHandler,'hr','','POST',{code:'QA-PRIVATE-CODE',displayName:'Fictional Person Secret',membershipId:'employee-member'},201)
  expect((await read('hr','people')).stations[0]).toMatchObject({counts:{active_people:1}})
  await call(createAttendanceHandler,'employee','','POST',{action:'in',confirmed:true,claimedDeviceAt:null},201,{'idempotency-key':'qa-office-attendance-001'})
  const leadBase={ownerMembershipId:'seller-member',title:'Fictional Customer Secret',nextAction:'QA discovery',nextActionAt:'2026-12-24T12:00:00Z'}
  const lead=await call(createPipelineHandler,'seller','','POST',{accountId:'account',contactId:null,...leadBase},201)
  expect((await read('seller','crm')).stations[0]).toMatchObject({counts:{opportunities_open:1,opportunities_won:0}})
  for(const [revision,stage] of [[1,'qualified'],[2,'proposal']])await call(createPipelineHandler,'seller','&id='+lead.id,'PATCH',{...leadBase,expectedRevision:revision,stage,reason:'QA proposal'})
  const quote=await call(createQuoteHandler,'seller','','POST',{opportunityId:lead.id,currency:'CLP',validUntil:'2026-12-25T12:00:00Z',lines:[{description:'Fictional quote',quantity:6,unitMinor:'100'}]},201)
  const order=await call(createQuoteAcceptanceHandler,'seller','','POST',{quoteId:quote.id,revision:1,acceptanceRef:'qa-office-accepted',confirmed:true},201)
  const p=await call(createPurchaseHandler,'warehouse','','POST',{purchaseRef:'qa-office-po',supplierLabel:'Fictional supplier secret',lines:[{itemId:'qa-item',unit:'piece',quantityMinor:'10'}]},201)
  await call(createPurchaseHandler,'warehouse','&id='+p.id,'PATCH',{lineId:p.lines[0].id,locationId:'qa-location',unit:'piece',quantityMinor:'10',receiptRef:'qa-office-receipt',confirmed:true},201)
  const reserved=await call(createReservationHandler,'warehouse','','POST',{orderId:order.id,itemId:'qa-item',locationId:'qa-location',unit:'piece',quantityMinor:'6',reservationRef:'qa-office-res',reason:'QA reservation',confirmed:true},201)
  expect((await read('warehouse','inventory')).stations[0]).toMatchObject({counts:{positions_on_hand:1,positions_reserved:1}})
  const ship=await call(createShipmentHandler,'warehouse','','POST',{reservationId:reserved.reservation.id,assigneeMembershipId:'operator-member',shipmentRef:'qa-office-shipment',confirmed:true},201)
  const s='&id='+ship.shipment.id
  await call(createShipmentHandler,'warehouse',s,'PATCH',{action:'release',reason:'QA release',confirmed:true})
  await call(createShipmentHandler,'operator',s,'PATCH',{action:'dispatch',reason:'QA dispatch',confirmed:true})
  await call(createDeliveryHandler,'operator',s,'POST',{outcome:'missing',unit:'piece',quantityMinor:'2',deliveryRef:'qa-office-short',evidenceLabel:'Synthetic evidence',reason:'QA shortage',confirmed:true},201)
  await call(createReceivablesHandler,'finance','','POST',{orderId:order.id,documentRef:'QA private receivable',issuedOn:date,dueOn:date},201)
  await call(createPayablesHandler,'finance','','POST',{documentRef:'QA private payable',category:'services',counterpartyLabel:'Secret fictional vendor',currency:'CLP',totalMinor:'200',issuedOn:date,dueOn:date},201)
  await call(createPayablesHandler,'finance','','POST',{documentRef:'QA USD payable',category:'services',counterpartyLabel:'Synthetic USD vendor',currency:'USD',totalMinor:'500',issuedOn:date,dueOn:date},201)
  await call(createCashHandler,'finance','','POST',{direction:'out',currency:'USD',amountMinor:'250',statementRef:'QA USD cash',occurredOn:date,evidenceLabel:'Synthetic statement evidence',confirmed:true},201)
  const all=await read('admin','all')
  const actual=await call(createManagementHandler,'admin','&from='+date+'&to='+date)
  expect(actual.operational.attendance_in).toBe(1)
  for(const station of all.stations){
   if(station.counts)for(const [metric,value] of Object.entries(station.counts))expect(value).toBe(actual.operational[metric])
   else expect(station.totals).toEqual(actual.finance.map((r:{currency:string;receivableDueMinor:string;payableDueMinor:string;pendingPayableMinor:string;cashNetMinor:string})=>({currency:r.currency,receivableDueMinor:r.receivableDueMinor,payableDueMinor:r.payableDueMinor,pendingPayableMinor:r.pendingPayableMinor,cashNetMinor:r.cashNetMinor})))
  }
  expect(all.stations).toMatchObject([
   {station:'people',counts:{active_people:1}},
   {station:'crm',counts:{opportunities_open:0,opportunities_won:1}},
   {station:'work',counts:{orders_open:1,orders_closed:0,orders_blocked:0}},
   {station:'inventory',counts:{positions_on_hand:1,positions_reserved:0}},
   {station:'logistics',counts:{shipments_dispatched:1,shipments_pending_delivery:1,shipments_unresolved_shortage:1}},
   {station:'finance',totals:[{currency:'CLP',receivableDueMinor:'600',pendingPayableMinor:'200',cashNetMinor:'0'},{currency:'USD',receivableDueMinor:'0',pendingPayableMinor:'500',cashNetMinor:'-250'}]}
  ])
  const serialized=JSON.stringify(all)
  for(const secret of [person.id,'QA-PRIVATE-CODE','Fictional Person Secret','Fictional Customer Secret','Fictional supplier secret','Secret fictional vendor','QA private receivable','attendance_in','break_start','employee-member'])expect(serialized).not.toContain(secret)
  for(const [actor,station] of Object.entries({hr:'people',seller:'crm',manager:'work',warehouse:'inventory',operator:'logistics',finance:'finance'} as const))expect((await read(actor,station)).stations).toEqual(all.stations.filter(s=>s.station===station))
  // Site A is populated; A2 remains empty despite sharing same tenant.
  expect((await read('admin','all','sa2')).stations.map(s=>s.state)).toEqual(OFFICE_STATIONS.map(()=> 'empty'))
  await call(createPeopleDirectoryHandler,'hr','','POST',{code:'QA-A2-PRIVATE',displayName:'Fictional site A2 secret',membershipId:null},201,{},'sa2')
  await call(createCashHandler,'finance','','POST',{direction:'in',currency:'USD',amountMinor:'900',statementRef:'QA A2 USD cash',occurredOn:date,evidenceLabel:'Synthetic A2 statement evidence',confirmed:true},201,{},'sa2')
  const second=await read('admin','all','sa2')
  expect(second.stations).toMatchObject([
   {station:'people',counts:{active_people:1}},
   {station:'crm',state:'empty'},{station:'work',state:'empty'},{station:'inventory',state:'empty'},{station:'logistics',state:'empty'},
   {station:'finance',totals:[{currency:'USD',receivableDueMinor:'0',pendingPayableMinor:'0',cashNetMinor:'900'}]}
  ])
  expect(await read('admin','all')).toEqual(all)
  expect((await read('finance','finance','sa2')).stations).toEqual(second.stations.filter(s=>s.station==='finance'))
  await expect(read('seller','crm','sa2')).rejects.toMatchObject({status:404})
 }finally{await f.close()}
},30000)

it('MCP-shaped adapter advertises only permitted station schema, binds server scope, rejects tampering without data queries and refreshes actual mutations',async()=>{
 const f=await fixture()
 try{
  expect(()=>createOfficeQaToolAdapter({mode:'disabled',pool:f.pool,clock,resolveScope:async()=>null} as never)).toThrow('Office QA adapter disabled')
  let trusted:{session:ReturnType<typeof session>;siteId:string}|null={session:session('seller'),siteId:'sa'},resolved=0
  const adapter=createOfficeQaToolAdapter({mode:'synthetic-qa',pool:f.pool,clock,resolveScope:async()=>{resolved++;return trusted}})
  const rpc=(method:string,params:unknown,id=1)=>({jsonrpc:'2.0',id,method,params})
  const list=()=>adapter(rpc('tools/list',{}))
  const call=(station:string,extra:Record<string,unknown>={})=>adapter(rpc('tools/call',{name:'office_read_station',arguments:{station,from:date,to:date,...extra}}))
  const result=(x:Awaited<ReturnType<typeof adapter>>)=>('result'in x?x.result:null) as any
  const dataQuery=()=>f.queries.some(q=>/operations_core\.(employee|attendance_event|crm_opportunity|work_order|inventory_kardex|finance_document|logistics_shipment)\b/.test(q))
  f.queries.length=0
  const staffList=result(await list())
  expect(staffList.tools).toHaveLength(1)
  expect(staffList.tools[0]).toMatchObject({name:'office_read_station',inputSchema:{additionalProperties:false,required:['station','from','to'],properties:{station:{enum:['crm']}}},annotations:{readOnlyHint:true,destructiveHint:false}})
  expect(dataQuery()).toBe(false)
  readOnlyQueries(f.queries)
  expect(result(await call('crm')).structuredContent.stations[0]).toMatchObject({station:'crm',state:'empty',counts:{opportunities_open:0}})
  // Valid caller request for a forbidden station gives one generic tool error.
  f.queries.length=0
  const forbidden=await call('people')
  expect(forbidden).toEqual({jsonrpc:'2.0',id:1,result:{isError:true,content:[{type:'text',text:'Office QA data unavailable.'}]}})
  expect(dataQuery()).toBe(false)
  expect(await call('all')).toEqual(forbidden)
  const previous=resolved;f.queries.length=0
  for(const extra of [{siteId:'sb'},{organizationId:'other'},{tenant:'other'},{role:'admin'},{subject:'admin'},{station:'all',siteId:'sa2'},{from:'2026-02-30'},{to:'2028-12-23'}]){
   expect(await call('crm',extra)).toMatchObject({error:{code:-32602}})
  }
  expect(await adapter(rpc('tools/call',{name:'office_write_station',arguments:{}}))).toMatchObject({error:{code:-32602}})
  expect(await adapter(rpc('tools/list',{cursor:'other'}))).toMatchObject({error:{code:-32602}})
  expect(await adapter(rpc('initialize',{}))).toMatchObject({error:{code:-32601}})
  expect(await adapter(rpc('resources/list',{}))).toMatchObject({error:{code:-32601}})
  expect(await adapter([{...rpc('tools/list',{})}])).toMatchObject({id:null,error:{code:-32600}})
  expect(await adapter({...rpc('tools/list',{}),role:'admin'})).toMatchObject({id:null,error:{code:-32600}})
  const maliciousArgs=Object.create(null);Object.defineProperty(maliciousArgs,'station',{get(){throw Error('Do not read accessor')},enumerable:true});maliciousArgs.from=date;maliciousArgs.to=date
  expect(await adapter(rpc('tools/call',{name:'office_read_station',arguments:maliciousArgs}))).toMatchObject({error:{code:-32602}})
  expect(resolved).toBe(previous);expect(f.queries).toHaveLength(0)
  // Existing handler mutation feeds the same source. No stale cache on repeat.
  const lead=await createPipelineHandler(f.deps('seller'))(new Request(origin+'/office-test?siteId=sa',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({accountId:'account',contactId:null,ownerMembershipId:'seller-member',title:'Fictional private lead',nextAction:'QA discovery',nextActionAt:'2026-12-24T12:00:00Z'})}))
  expect(lead.status).toBe(201)
  const leadId=(await lead.json()).data.id
  const refreshed=result(await call('crm'))
  expect(refreshed.structuredContent.stations[0]).toMatchObject({station:'crm',counts:{opportunities_open:1}})
  expect(JSON.parse(refreshed.content[0].text)).toEqual(refreshed.structuredContent)
  const json=JSON.stringify(refreshed)
  for(const forbiddenText of [leadId,'Fictional private lead','seller-member','siteId','organizationId','subject'])expect(json).not.toContain(forbiddenText)
  // Trusted resolver can switch its fixture scope; unlike caller input, this
  // is the server's decision, and each list/read reauthorizes.
  trusted={session:session('admin'),siteId:'sa'}
  f.queries.length=0
  expect(result(await list()).tools[0].inputSchema.properties.station.enum).toEqual([...OFFICE_STATIONS,'all'])
  expect(dataQuery()).toBe(false)
  expect(result(await call('all')).structuredContent.stations).toHaveLength(6)
  trusted={session:session('seller'),siteId:'sa2'}
  expect(await call('crm')).toEqual(forbidden)
  const listDenied=await list()
  expect(listDenied).toEqual({jsonrpc:'2.0',id:1,error:{code:-32000,message:'Office QA unavailable'}})
  trusted={session:session('seller'),siteId:'sb'}
  expect(await call('crm')).toEqual(forbidden);expect(await list()).toEqual(listDenied)
  trusted={session:session('seller','other'),siteId:'sa'}
  expect(await call('crm')).toEqual(forbidden);expect(await list()).toEqual(listDenied)
  trusted={session:session('security'),siteId:'sa'}
  expect(await call('crm')).toEqual(forbidden);expect(await list()).toEqual(listDenied)
  trusted={session:{...session('admin'),revoked:true},siteId:'sa'}
  expect(await call('crm')).toEqual(forbidden);expect(await list()).toEqual(listDenied)
  trusted=null
  expect(await call('crm')).toEqual(forbidden);expect(await list()).toEqual(listDenied)
  const failed=createOfficeQaToolAdapter({mode:'synthetic-qa',pool:f.pool,clock,resolveScope:async()=>{throw Error('Server private error details')}})
  expect(await failed(rpc('tools/call',{name:'office_read_station',arguments:{station:'crm',from:date,to:date}}))).toEqual(forbidden)
 }finally{await f.close()}
},30000)

it('adapter binds caller primitives before scope await and copies exact trusted session/site before first SQL await',async()=>{
 const f=await fixture()
 try{
  const args={station:'crm',from:date,to:date}
  const envelope={jsonrpc:'2.0',id:17,method:'tools/call',params:{name:'office_read_station',arguments:args}}
  let release!:()=>void
  const blocked=new Promise<void>(resolve=>{release=resolve})
  const adapter=createOfficeQaToolAdapter({mode:'synthetic-qa',pool:f.pool,clock,resolveScope:async()=>{await blocked;return {session:session('admin'),siteId:'sa'}}})
  const pending=adapter(envelope)
  args.station='finance';args.from='2000-01-01';args.to='2000-01-02';envelope.id=999
  release()
  expect(await pending).toMatchObject({id:17,result:{isError:false,structuredContent:{from:date,to:date,stations:[{station:'crm'}]}}})

  // A server resolver may reuse an ordinary mutable object. Changing it during
  // first SQL query must not replace the already bound session or trusted site.
  const shared={session:session('seller'),siteId:'sa'}
  let queryMutated=false
  const wrapper:TenantPool={connect:async()=>{
   const connection=await f.pool.connect()
   return {release:discard=>connection.release(discard),query:<T>(sql:string,params?:readonly unknown[])=>{
    if(!queryMutated){queryMutated=true;Object.assign(shared.session,session('other-admin','other'));shared.siteId='sb'}
    return connection.query<T>(sql,params)
   }}
  }}
  const scoped=createOfficeQaToolAdapter({mode:'synthetic-qa',pool:wrapper,clock,resolveScope:async()=>shared})
  const call=(station:string)=>({jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'office_read_station',arguments:{station,from:date,to:date}}})
  expect(await scoped(call('crm'))).toMatchObject({result:{isError:false,structuredContent:{capabilities:[{station:'crm',readOnly:true}],stations:[{station:'crm',state:'empty'}]}}})
  expect(queryMutated).toBe(true)
  // The next invocation binds fresh scope, not the previous snapshot.
  expect(await scoped(call('people'))).toMatchObject({result:{isError:false,structuredContent:{stations:[{station:'people',counts:{active_people:1}}]}}})
  for(const invalid of [
   {session:session('admin'),siteId:'sa',role:'admin'},
   {session:{...session('admin'),role:'admin'},siteId:'sa'},
   {session:{...session('admin'),revoked:undefined},siteId:'sa'},
   {session:session('admin'),siteId:42},
  ]){
   const strict=createOfficeQaToolAdapter({mode:'synthetic-qa',pool:f.pool,clock,resolveScope:async()=>invalid as never})
   f.queries.length=0
   expect(await strict(call('crm'))).toMatchObject({result:{isError:true}})
   expect(await strict({jsonrpc:'2.0',id:2,method:'tools/list',params:{}})).toMatchObject({error:{code:-32000}})
   expect(f.queries).toHaveLength(0)
  }
 }finally{await f.close()}
},30000)
