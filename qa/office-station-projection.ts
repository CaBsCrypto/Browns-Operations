// Unrouted, read-only synthetic office projection experiment. Never accept an
// identity/role from a browser or agent. No public API/MCP or persistent registry.
import {ApiFault,coreRepository,validId} from '../src/lib/server/core-api'
import {authorize,type Action,type Role} from '../src/lib/core/authorization'
import {withTenantTransaction,type TenantPool,type SqlExecutor} from '../src/lib/server/tenant-transaction'
import type {VerifiedSession} from '../src/lib/server/session-context'
import {cashRange} from '../src/lib/server/finance-cash'
import {financialTotals} from '../src/lib/server/finance-report'
import {isCurrency} from '../src/lib/finance/money'
export const OFFICE_STATIONS=['people','crm','work','inventory','logistics','finance'] as const
export type OfficeStation=typeof OFFICE_STATIONS[number]
const ownStation:Partial<Record<Role,OfficeStation>>={hr:'people',sales:'crm',manager:'work',warehouse:'inventory',operations:'logistics',finance:'finance'}
const stationAction:Record<OfficeStation,Action>={people:'people:directory',crm:'crm:read',work:'work:read',inventory:'stock:read',logistics:'logistics:read',finance:'finance:read'}
const metricNames={
 people:['active_people'],
 crm:['opportunities_open','opportunities_won'],
 work:['orders_open','orders_closed','orders_blocked'],
 inventory:['positions_on_hand','positions_reserved'],
 logistics:['shipments_dispatched','shipments_pending_delivery','shipments_unresolved_shortage'],
} as const
type CountStation=Exclude<OfficeStation,'finance'>
type Funds={currency:'CLP'|'USD';receivableDueMinor:string;payableDueMinor:string;pendingPayableMinor:string;cashNetMinor:string}
type Station={station:OfficeStation;state:'empty'|'available';counts?:Record<string,number>;totals?:Funds[]}
type Selection={siteId:string;station:OfficeStation|'all';from:string;to:string}
const countSql:Record<CountStation,string>={
 // Deliberate omission of individual and small-cohort attendance/shift counts:
 // no office presence, working-hours or performance inference from marks.
 people:`SELECT count(*)::int AS active_people FROM operations_core.employee WHERE organization_id=$1 AND site_id=$2 AND active`,
 crm:`SELECT count(*) FILTER(WHERE stage NOT IN ('won','lost'))::int AS opportunities_open,
 count(*) FILTER(WHERE stage='won')::int AS opportunities_won FROM operations_core.crm_opportunity WHERE organization_id=$1 AND site_id=$2`,
 work:`SELECT count(*) FILTER(WHERE status<>'closed')::int AS orders_open,count(*) FILTER(WHERE status='closed')::int AS orders_closed,
 count(*) FILTER(WHERE status='blocked')::int AS orders_blocked FROM operations_core.work_order WHERE organization_id=$1 AND site_id=$2`,
 inventory:`WITH positions AS (SELECT item_id,location_id,unit,sum(CASE WHEN direction='in' THEN quantity_minor ELSE -quantity_minor END) AS balance FROM operations_core.inventory_kardex WHERE organization_id=$1 AND site_id=$2 GROUP BY item_id,location_id,unit),
 reserved AS (SELECT DISTINCT item_id,location_id FROM operations_core.inventory_active_reservation WHERE organization_id=$1 AND site_id=$2)
 SELECT (SELECT count(*)::int FROM positions WHERE balance>0) AS positions_on_hand,(SELECT count(*)::int FROM reserved) AS positions_reserved`,
 logistics:`WITH shipments AS (
 SELECT s.id,r.quantity_minor,
 coalesce((SELECT sum(d.quantity_minor) FROM operations_core.logistics_delivery_event d WHERE d.organization_id=s.organization_id AND d.shipment_id=s.id),0) AS accounted,
 coalesce((SELECT sum(d.quantity_minor) FROM operations_core.logistics_delivery_event d WHERE d.organization_id=s.organization_id AND d.shipment_id=s.id AND d.outcome='missing'),0) AS missing,
 coalesce((SELECT sum(t.quantity_minor) FROM operations_core.logistics_return t JOIN operations_core.logistics_delivery_event d ON d.organization_id=t.organization_id AND d.id=t.delivery_event_id WHERE t.organization_id=s.organization_id AND t.shipment_id=s.id AND d.outcome='missing'),0) AS recovered
 FROM operations_core.logistics_shipment s JOIN operations_core.inventory_reservation r ON r.organization_id=s.organization_id AND r.id=s.reservation_id
 WHERE s.organization_id=$1 AND s.site_id=$2 AND EXISTS(SELECT 1 FROM operations_core.logistics_shipment_event e WHERE e.organization_id=s.organization_id AND e.shipment_id=s.id AND e.event_kind='dispatch'))
 SELECT count(*)::int AS shipments_dispatched,count(*) FILTER(WHERE accounted<quantity_minor)::int AS shipments_pending_delivery,
 count(*) FILTER(WHERE missing>recovered)::int AS shipments_unresolved_shortage FROM shipments`
}
function amount(x:unknown,signed=false):string{
 if(typeof x!=='string'||!(signed?/^(0|-?[1-9]\d{0,31})$/:/^(0|[1-9]\d{0,31})$/).test(x)||/\s/.test(x))throw new ApiFault(503)
 return x
}
async function project(sql:SqlExecutor,org:string,site:string,station:OfficeStation,from:string,to:string):Promise<Station>{
 if(station==='finance'){
  const rows=await financialTotals(sql,org,site,from,to),seen=new Set()
  const totals=rows.map(r=>{
   if(!isCurrency(r.currency)||seen.has(r.currency))throw new ApiFault(503)
   seen.add(r.currency)
   return {currency:r.currency,receivableDueMinor:amount(r.receivable_due_minor),payableDueMinor:amount(r.payable_due_minor),pendingPayableMinor:amount(r.pending_payable_minor),cashNetMinor:amount(r.cash_net_minor,true)}
  })
  return {station,state:totals.length?'available':'empty',totals}
 }
 const rows=(await sql.query<Record<string,unknown>>(countSql[station],[org,site])).rows
 if(rows.length!==1)throw new ApiFault(503)
 const counts:Record<string,number>={}
 for(const key of metricNames[station]){
  const value=rows[0][key];if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0)throw new ApiFault(503)
  counts[key]=value
 }
 return {station,state:Object.values(counts).some(v=>v>0)?'available':'empty',counts}
}
function validSite(siteId:unknown):siteId is string{return typeof siteId==='string'&&validId(siteId)&&!/\s/.test(siteId)}
/** Same existing action/site authorization for capability discovery and reads.
 * Listing capabilities must not query any domain aggregate.
 */
async function resolveStationAccess(sql:SqlExecutor,deadline:(value:string)=>void,session:VerifiedSession,siteId:string,clock:()=>Date,station?:OfficeStation|'all'){
 const repos=coreRepository(sql),orgId=session.activeOrganizationId
 const org=await repos.loadOrganization(orgId),membership=await repos.loadMembership(orgId,session.subject),site=await repos.loadSite(orgId,siteId)
 if(!membership||!org||!site)throw new ApiFault(404)
 const admin=membership.role==='owner'||membership.role==='admin'
 const own=ownStation[membership.role as Role]
 if(!admin&&!own)throw new ApiFault(404)
 const allowed:readonly OfficeStation[]=admin?OFFICE_STATIONS:own?[own]:[]
 const requested=station===undefined?allowed:station==='all'?admin?allowed:[]:allowed.includes(station)?[station]:[]
 if(!requested.length)throw new ApiFault(404)
 for(const item of requested){
  const access=authorize({principal:{subject:session.subject,authenticated:true},organization:org,membership,site,now:clock()},
   {organizationId:orgId,siteId,action:admin?'management:aggregate':stationAction[item]})
  if(!access.allowed)throw new ApiFault(404)
 }
 if(membership.expiresAt!=null)deadline(membership.expiresAt)
 return {orgId,allowed,requested}
}
export async function readOfficeQaCapabilities(pool:TenantPool,session:VerifiedSession,siteId:string,clock:()=>Date){
 if(!validSite(siteId))throw new ApiFault(400)
 return withTenantTransaction(pool,session,async(sql,deadline)=>{
  const access=await resolveStationAccess(sql,deadline,session,siteId,clock)
  return access.allowed.map(station=>({station,readOnly:true as const}))
 },clock)
}
/** Server-trusted synthetic session only. Selector includes no role, subject or org.
 * Never call from a real public endpoint until authority and data/governance review.
 */
export async function readOfficeQaProjection(pool:TenantPool,session:VerifiedSession,input:Selection,clock:()=>Date){
 if(!input||typeof input!=='object'||Object.keys(input).length!==4||Object.keys(input).some(k=>!['siteId','station','from','to'].includes(k))||
 !validSite(input.siteId)||typeof input.from!=='string'||typeof input.to!=='string'||
 (input.station!=='all'&&!OFFICE_STATIONS.includes(input.station)))throw new ApiFault(400)
 const range=cashRange(new URLSearchParams({from:input.from,to:input.to}))
 return withTenantTransaction(pool,session,async(sql,deadline)=>{
  const {orgId,allowed,requested}=await resolveStationAccess(sql,deadline,session,input.siteId,clock,input.station)
  const stations:Station[]=[]
  // Only allowed selected stations are queried; no all-module raw read followed
  // by filtering for module managers. Each SQL statement is aggregate-only.
  for(const station of requested)stations.push(await project(sql,orgId,input.siteId,station,range.from,range.to))
  return {source:'synthetic-sql-qa',siteId:input.siteId,...range,capabilities:allowed.map(station=>({station,readOnly:true as const})),stations,
   basis:'People active count only; no attendance or biometric metrics. CRM/work/inventory/logistics current; finance civil cutoffs and currency minor units; separate snapshots.'}
 },clock)
}
