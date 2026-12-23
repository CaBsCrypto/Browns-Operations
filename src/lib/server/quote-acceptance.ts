import {randomUUID} from 'node:crypto'
import {ApiFault,apiError,apiSuccess,authorizedApi,readJsonObject,validId,type ApiDependencies} from './core-api'
import {requireSameOrigin,exactFields,auditDomain,domainFault} from './crm-input'
type Deps=ApiDependencies&{allowedOrigin:string}
type OrderRow={id:string;opportunity_id:string;account_id:string;quote_id:string;quote_revision:number;currency:string;total_minor:string;status:string;revision:number;acceptance_ref?:string}
const columns='id,opportunity_id,account_id,quote_id,quote_revision,currency,total_minor::text,status,revision'
const view=(r:OrderRow)=>({id:r.id,opportunityId:r.opportunity_id,accountId:r.account_id,quoteId:r.quote_id,quoteRevision:r.quote_revision,currency:r.currency,totalMinor:r.total_minor,status:r.status,revision:r.revision})
export function createQuoteAcceptanceHandler(deps:Deps){
 return async(request:Request):Promise<Response>=>{
  if(request.method!=='POST')return apiError(405)
  try{
   requireSameOrigin(request,deps.allowedOrigin)
   const q=new URL(request.url).searchParams,siteId=q.get('siteId')
   if(q.size!==1||!siteId||!validId(siteId))throw new ApiFault(400)
   const input=await readJsonObject(request)
   exactFields(input,['quoteId','revision','acceptanceRef','confirmed'])
   const quoteId=input.quoteId,revision=input.revision,reference=input.acceptanceRef
   if(typeof quoteId!=='string'||!validId(quoteId)||!Number.isInteger(revision)||Number(revision)<1||typeof reference!=='string'||!validId(reference)||input.confirmed!==true)throw new ApiFault(400)
   const result=await authorizedApi(request,{action:'crm:write',siteId},deps,async(sql,ctx)=>{
    const org=ctx.organizationId
    const quote=(await sql.query<{id:string;opportunity_id:string;currency:string}>('SELECT id,opportunity_id,currency FROM operations_core.crm_quote WHERE organization_id=$1 AND site_id=$2 AND id=$3',[org,siteId,quoteId])).rows[0]
    if(!quote)throw new ApiFault(404)
    // The same stable row serializes quote edits and order creation.
    const opp=(await sql.query<{id:string;account_id:string;owner_membership_id:string;title:string;revision:number;stage:string}>('SELECT id,account_id,owner_membership_id,title,revision,stage FROM operations_core.crm_opportunity WHERE organization_id=$1 AND site_id=$2 AND id=$3 FOR UPDATE',[org,siteId,quote.opportunity_id])).rows[0]
    if(!opp)throw new ApiFault(404)
    const existing=(await sql.query<OrderRow>(`SELECT w.id,w.opportunity_id,w.account_id,w.quote_id,w.quote_revision,w.currency,w.total_minor::text,w.status,w.revision,a.acceptance_ref
    FROM operations_core.work_order w JOIN operations_core.quote_acceptance a ON a.organization_id=w.organization_id AND a.order_id=w.id
    WHERE w.organization_id=$1 AND w.opportunity_id=$2 AND w.site_id=$3`,[org,opp.id,siteId])).rows[0]
    if(existing){
     if(existing.quote_id!==quoteId||existing.quote_revision!==revision||existing.acceptance_ref!==reference)throw new ApiFault(409)
     return {order:view(existing),replay:true}
    }
    if(!['proposal','negotiation'].includes(opp.stage))throw new ApiFault(409)
    if(!(await sql.query('SELECT id FROM operations_core.crm_account WHERE organization_id=$1 AND site_id=$2 AND id=$3 AND active FOR SHARE',[org,siteId,opp.account_id])).rows.length)throw new ApiFault(409)
    const version=(await sql.query<{revision:number;valid_until:Date|string;total_minor:string}>('SELECT revision,valid_until,total_minor::text FROM operations_core.crm_quote_version WHERE organization_id=$1 AND quote_id=$2 ORDER BY revision DESC LIMIT 1',[org,quoteId])).rows[0]
    if(!version||version.revision!==revision||new Date(version.valid_until).getTime()<=(deps.now??(()=>new Date()))().getTime())throw new ApiFault(409)
    const sums=(await sql.query<{count:number;total:string}>('SELECT count(*)::int AS count,coalesce(sum(total_minor),0)::text AS total FROM operations_core.crm_quote_line WHERE organization_id=$1 AND quote_id=$2 AND revision=$3',[org,quoteId,revision])).rows[0]
    if(!sums||sums.count<1||BigInt(sums.total)!==BigInt(version.total_minor))throw new ApiFault(409)
    const orderId=randomUUID()
    const order=(await sql.query<OrderRow>(`INSERT INTO operations_core.work_order(organization_id,id,site_id,opportunity_id,account_id,quote_id,quote_revision,currency,total_minor)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::bigint) RETURNING ${columns}`,[org,orderId,siteId,opp.id,opp.account_id,quoteId,revision,quote.currency,version.total_minor])).rows[0]
    await sql.query('INSERT INTO operations_core.quote_acceptance(organization_id,order_id,accepted_by,acceptance_ref) VALUES($1,$2,$3,$4)',[org,orderId,ctx.subject,reference])
    await sql.query("UPDATE operations_core.crm_opportunity SET stage='won',next_action=NULL,next_action_at=NULL,revision=revision+1,updated_at=now() WHERE organization_id=$1 AND id=$2",[org,opp.id])
    await sql.query(`INSERT INTO operations_core.crm_opportunity_history(organization_id,opportunity_id,revision,owner_membership_id,stage,title,next_action,next_action_at,actor_subject,reason)
     VALUES($1,$2,$3,$4,'won',$5,NULL,NULL,$6,'Recorded quote acceptance')`,[org,opp.id,opp.revision+1,opp.owner_membership_id,opp.title,ctx.subject])
    await sql.query("INSERT INTO operations_core.work_order_history(organization_id,order_id,revision,status,actor_subject,reason) VALUES($1,$2,1,'confirmed',$3,'Order generated from recorded acceptance')",[org,orderId,ctx.subject])
    await auditDomain(sql,org,ctx.subject,'crm:write','crm_quote_acceptance',quoteId)
    await auditDomain(sql,org,ctx.subject,'crm:write','work_order',orderId)
    return {order:view(order),replay:false}
   })
   return apiSuccess(result.order,result.replay?200:201)
  }catch(error){return domainFault(error)}
 }
}
