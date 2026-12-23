import {createHash,randomUUID} from 'node:crypto'
import {ApiFault,apiError,apiSuccess,authorizedApi,readJsonObject,type ApiDependencies} from './core-api'
import {requireSameOrigin,exactFields,plainText,normalizedKey,auditDomain,domainFault} from './crm-input'
import {documentScope} from './finance-documents'
import type {SqlExecutor} from './tenant-transaction'
type Deps=ApiDependencies&{allowedOrigin:string}
const RULES=['blocked_orders','pending_payables','unresolved_shortages','fully_reserved_positions'] as const
type Rule=typeof RULES[number]
type Counts=Record<Rule,number>
const DEFAULT_THRESHOLDS:Counts={blocked_orders:1,pending_payables:1,unresolved_shortages:1,fully_reserved_positions:1}
function parseThresholds(x:unknown):Counts{
 if(x===null)return {...DEFAULT_THRESHOLDS}
 if(!x||typeof x!=='object'||Array.isArray(x))throw new ApiFault(400)
 const r=x as Record<string,unknown>;exactFields(r,RULES)
 if(RULES.some(k=>!Number.isInteger(r[k])||Number(r[k])<1||Number(r[k])>1000))throw new ApiFault(400)
 return Object.fromEntries(RULES.map(k=>[k,Number(r[k])])) as Counts
}
async function counts(sql:SqlExecutor,org:string,site:string){
 return (await sql.query<Counts>(`WITH positions AS (
 SELECT item_id,location_id,unit,sum(CASE WHEN direction='in' THEN quantity_minor ELSE -quantity_minor END) AS balance FROM operations_core.inventory_kardex WHERE organization_id=$1 AND site_id=$2 GROUP BY item_id,location_id,unit
 ),reserved AS (SELECT item_id,location_id,unit,sum(quantity_minor) AS quantity FROM operations_core.inventory_active_reservation WHERE organization_id=$1 AND site_id=$2 GROUP BY item_id,location_id,unit),
 shortages AS (
 SELECT d.id,d.quantity_minor,coalesce((SELECT sum(t.quantity_minor) FROM operations_core.logistics_return t WHERE t.organization_id=d.organization_id AND t.delivery_event_id=d.id),0) AS recovered
 FROM operations_core.logistics_delivery_event d WHERE organization_id=$1 AND site_id=$2 AND outcome='missing')
 SELECT (SELECT count(*)::int FROM operations_core.work_order WHERE organization_id=$1 AND site_id=$2 AND status='blocked') AS blocked_orders,
 (SELECT count(*)::int FROM operations_core.finance_document d WHERE organization_id=$1 AND site_id=$2 AND kind='payable' AND NOT EXISTS(SELECT 1 FROM operations_core.finance_payable_decision a WHERE a.organization_id=d.organization_id AND a.document_id=d.id)) AS pending_payables,
 (SELECT count(*)::int FROM shortages WHERE quantity_minor>recovered) AS unresolved_shortages,
 (SELECT count(*)::int FROM positions p JOIN reserved r USING(item_id,location_id,unit) WHERE p.balance<=r.quantity) AS fully_reserved_positions`,[org,site])).rows[0]
}
async function scanView(sql:SqlExecutor,org:string,site:string,id:string){
 const s=(await sql.query<{id:string;scan_ref:string;observed_at:Date|string;observed_by:string;observations:unknown[]}>(`SELECT s.id,s.scan_ref,s.observed_at,s.observed_by,
 (SELECT json_agg(o ORDER BY rule) FROM (SELECT o.rule,o.threshold,o.observed_count,(o.observed_count>=o.threshold) AS triggered,a.acknowledged_at,a.reason AS acknowledgement_reason,a.acknowledged_by
 FROM operations_core.management_alert_observation o LEFT JOIN operations_core.management_alert_ack a ON a.organization_id=o.organization_id AND a.scan_id=o.scan_id AND a.rule=o.rule
 WHERE o.organization_id=s.organization_id AND o.scan_id=s.id)o) AS observations
 FROM operations_core.management_alert_scan s WHERE organization_id=$1 AND site_id=$2 AND id=$3`,[org,site,id])).rows[0]
 if(!s)throw new ApiFault(404);return s
}
export function createManagementAlertsHandler(deps:Deps){
 return async(request:Request):Promise<Response>=>{
  if(!['GET','POST','PATCH'].includes(request.method))return apiError(405)
  try{
   const {siteId,id}=documentScope(request)
   if(request.method==='GET')return apiSuccess(await authorizedApi(request,{action:'management:aggregate',siteId},deps,async(sql,ctx)=>{
    if(id)return scanView(sql,ctx.organizationId,siteId,id)
    return {scans:(await sql.query('SELECT id,scan_ref,observed_at FROM operations_core.management_alert_scan WHERE organization_id=$1 AND site_id=$2 ORDER BY observed_at DESC,id LIMIT 100',[ctx.organizationId,siteId])).rows,current:await counts(sql,ctx.organizationId,siteId),defaultThresholds:DEFAULT_THRESHOLDS}
   }))
   requireSameOrigin(request,deps.allowedOrigin)
   const input=await readJsonObject(request)
   if(request.method==='POST'){
    if(id)throw new ApiFault(400)
    exactFields(input,['scanRef','thresholds'])
    const ref=plainText(input.scanRef),key=normalizedKey(ref),thresholds=parseThresholds(input.thresholds)
    const result=await authorizedApi(request,{action:'management:alerts:write',siteId},deps,async(sql,ctx)=>{
     const org=ctx.organizationId,digest=createHash('sha256').update(JSON.stringify([ref,thresholds,ctx.subject])).digest('hex'),newId=randomUUID()
     // Unique scan reference is an idempotency boundary. Concurrent insert waits for first commit.
     const inserted=(await sql.query<{id:string}>(`INSERT INTO operations_core.management_alert_scan(organization_id,id,site_id,scan_ref,reference_key,request_digest,observed_by) VALUES($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT(organization_id,site_id,reference_key) DO NOTHING RETURNING id`,[org,newId,siteId,ref,key,digest,ctx.subject])).rows[0]
     if(!inserted){
      const prev=(await sql.query<{id:string;request_digest:string}>('SELECT id,request_digest FROM operations_core.management_alert_scan WHERE organization_id=$1 AND site_id=$2 AND reference_key=$3',[org,siteId,key])).rows[0]
      if(!prev||prev.request_digest!==digest)throw new ApiFault(409)
      return {scan:await scanView(sql,org,siteId,prev.id),replay:true}
     }
     const observed=await counts(sql,org,siteId)
     for(const rule of RULES)await sql.query('INSERT INTO operations_core.management_alert_observation(organization_id,scan_id,site_id,rule,observed_count,threshold) VALUES($1,$2,$3,$4,$5,$6)',[org,newId,siteId,rule,observed[rule],thresholds[rule]])
     await auditDomain(sql,org,ctx.subject,'management:alerts:write','management_alert_scan',newId)
     return {scan:await scanView(sql,org,siteId,newId),replay:false}
    })
    return apiSuccess(result,result.replay?200:201)
   }
   if(!id)throw new ApiFault(400)
   exactFields(input,['rule','reason'])
   if(!RULES.includes(input.rule as Rule))throw new ApiFault(400)
   const reason=plainText(input.reason,500,5)
   return apiSuccess(await authorizedApi(request,{action:'management:alerts:write',siteId},deps,async(sql,ctx)=>{
    const org=ctx.organizationId
    const o=(await sql.query<{observed_count:number;threshold:number}>('SELECT observed_count,threshold FROM operations_core.management_alert_observation WHERE organization_id=$1 AND site_id=$2 AND scan_id=$3 AND rule=$4',[org,siteId,id,input.rule])).rows[0]
    if(!o)throw new ApiFault(404);if(o.observed_count<o.threshold)throw new ApiFault(409)
    const inserted=(await sql.query('INSERT INTO operations_core.management_alert_ack(organization_id,scan_id,site_id,rule,acknowledged_by,reason) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING scan_id',[org,id,siteId,input.rule,ctx.subject,reason])).rows.length
    if(!inserted){
     const prev=(await sql.query<{acknowledged_by:string;reason:string}>('SELECT acknowledged_by,reason FROM operations_core.management_alert_ack WHERE organization_id=$1 AND scan_id=$2 AND rule=$3',[org,id,input.rule])).rows[0]
     if(!prev||prev.acknowledged_by!==ctx.subject||prev.reason!==reason)throw new ApiFault(409)
    }else await auditDomain(sql,org,ctx.subject,'management:alerts:write','management_alert_ack',id)
    return {scan:await scanView(sql,org,siteId,id),replay:!inserted}
   }))
  }catch(e){return domainFault(e)}
 }
}
// Read-only queue: actual independent approval must still use the original domain handlers.
export function createApprovalQueueHandler(deps:ApiDependencies){
 return async(request:Request):Promise<Response>=>{
  if(request.method!=='GET')return apiError(405)
  try{
   const {siteId,id}=documentScope(request);if(id)throw new ApiFault(400)
   return apiSuccess(await authorizedApi(request,{action:'management:approval_queue',siteId},deps,async(sql,ctx)=>{
    const result=(await sql.query<{pending:unknown;history:unknown}>(`WITH pending AS (
     SELECT 'work' AS kind,s.order_id AS resource_id,s.revision,s.submitted_at AS at FROM operations_core.work_review_submission s JOIN operations_core.work_order w ON w.organization_id=s.organization_id AND w.id=s.order_id AND w.revision=s.revision AND w.status='ready_review'
     WHERE s.organization_id=$1 AND s.site_id=$2 AND NOT EXISTS(SELECT 1 FROM operations_core.work_review_decision d WHERE d.organization_id=s.organization_id AND d.order_id=s.order_id AND d.submission_revision=s.revision)
     UNION ALL
     SELECT 'payable',d.id,NULL,d.created_at FROM operations_core.finance_document d WHERE d.organization_id=$1 AND d.site_id=$2 AND d.kind='payable' AND NOT EXISTS(SELECT 1 FROM operations_core.finance_payable_decision a WHERE a.organization_id=d.organization_id AND a.document_id=d.id)
    ), history AS (
     SELECT 'work' AS kind,d.order_id AS resource_id,d.submission_revision AS revision,d.decision,d.decided_by,d.decided_at AS at FROM operations_core.work_review_decision d JOIN operations_core.work_review_submission s ON s.organization_id=d.organization_id AND s.order_id=d.order_id AND s.revision=d.submission_revision WHERE s.organization_id=$1 AND s.site_id=$2
     UNION ALL
     SELECT 'payable',d.document_id,NULL,d.decision,d.decided_by,d.decided_at FROM operations_core.finance_payable_decision d WHERE d.organization_id=$1 AND d.site_id=$2
    ) SELECT (SELECT coalesce(json_agg(p ORDER BY at,kind,resource_id),'[]'::json) FROM (SELECT * FROM pending ORDER BY at,kind,resource_id LIMIT 200)p) AS pending,
    (SELECT coalesce(json_agg(h ORDER BY at DESC,kind,resource_id),'[]'::json) FROM (SELECT * FROM history ORDER BY at DESC,kind,resource_id LIMIT 200)h) AS history`,[ctx.organizationId,siteId])).rows[0]
    return {...result,detailLimit:200,decisionVia:'existing work-review and finance-payables handlers'}
   }))
  }catch(e){return domainFault(e)}
 }
}
