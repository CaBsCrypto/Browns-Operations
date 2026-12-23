// @vitest-environment node
import {PGlite} from '@electric-sql/pglite'
import {beforeAll,afterAll,it,expect} from 'vitest'
import {readFileSync,readdirSync} from 'node:fs'
import {createApprovalQueueHandler} from '../../lib/server/management-alerts'
import {createCrmDirectoryHandler} from '../../lib/server/crm-directory'
import {createPipelineHandler} from '../../lib/server/crm-pipeline'
import {createQuoteHandler} from '../../lib/server/crm-quotes'
import {createQuoteAcceptanceHandler} from '../../lib/server/quote-acceptance'
import {createWorkPlanningHandler} from '../../lib/server/work-planning'
import {createWorkEvidenceHandler,createWorkIncidentHandler} from '../../lib/server/work-evidence'
import {createWorkReviewHandler} from '../../lib/server/work-review'
import {withTenantTransaction} from '../../lib/server/tenant-transaction'
import type {ApiDependencies} from '../../lib/server/core-api'
let db:PGlite,pool:ApiDependencies['pool']
const now=()=>new Date('2026-12-23T06:00Z')
const session=(subject='seller',org='a')=>({subject,activeOrganizationId:org,expiresAt:'2026-12-23T10:00Z',revoked:false})
const deps=(subject='seller',org='a')=>({sessions:{readVerifiedSession:async()=>session(subject,org)},pool,now,allowedOrigin:'https://qa.invalid'})
type Factory=(d:ReturnType<typeof deps>)=>(r:Request)=>Promise<Response>
async function invoke(factory:Factory,subject:string,method:string,query:string,body?:unknown,expected=200,org='a'){
 const site=org==='a'?'sa':'sb'
 const res=await factory(deps(subject,org))(new Request('https://qa.invalid/flow?siteId='+site+'&'+query,{method,headers:{origin:'https://qa.invalid','content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})}))
 expect(res.status).toBe(expected)
 return (await res.json()).data
}
beforeAll(async()=>{
 db=new PGlite()
 for(const name of readdirSync('db/migrations').filter(x=>x.endsWith('.sql')).sort())await db.exec(readFileSync('db/migrations/'+name,'utf8'))
 await db.exec(`CREATE ROLE commercial_qa NOLOGIN NOSUPERUSER NOBYPASSRLS;
 GRANT USAGE ON SCHEMA operations_core TO commercial_qa;
 GRANT SELECT,UPDATE ON operations_core.organization,operations_core.site,operations_core.membership,operations_core.membership_site TO commercial_qa;
 GRANT SELECT,INSERT,UPDATE ON operations_core.crm_account,operations_core.crm_contact,operations_core.crm_opportunity,operations_core.work_order,operations_core.work_task,operations_core.work_incident TO commercial_qa;
 GRANT SELECT,INSERT ON operations_core.crm_quote,operations_core.crm_quote_version,operations_core.crm_quote_line,operations_core.quote_acceptance,operations_core.crm_opportunity_history,operations_core.work_order_history,operations_core.work_task_history,operations_core.work_evidence,operations_core.work_review_submission,operations_core.work_review_decision,operations_core.audit_event TO commercial_qa;
 GRANT SELECT ON operations_core.finance_document,operations_core.finance_payable_decision TO commercial_qa;
 INSERT INTO operations_core.organization(id,name) VALUES('a','A'),('b','B');
 INSERT INTO operations_core.site(organization_id,id,name) VALUES('a','sa','A'),('b','sb','B');
 INSERT INTO operations_core.membership(organization_id,id,subject,role,organization_wide) VALUES
 ('a','s','seller','sales',true),('a','o','operator','operations',true),('a','m','manager','manager',true),('b','bs','seller-b','sales',true),('b','bm','manager-b','manager',true);
 SET ROLE commercial_qa;`)
 pool={connect:async()=>({query:<T>(q:string,p?:readonly unknown[])=>db.query<T>(q,p?[...p]:undefined),release:async()=>{}})}
},30000)
afterAll(async()=>db?.close())
it('commercial journey through real domain handlers: prospect, immutable quote, duplicate, task, incident and independent closure',async()=>{
 const account=await invoke(createCrmDirectoryHandler,'seller','POST','kind=accounts',{name:'Fictional Company',reference:'QA001'},201)
 const contact=await invoke(createCrmDirectoryHandler,'seller','POST','kind=contacts',{accountId:account.id,name:'Fictional Contact',email:'qa@example.invalid',phone:null},201)
 await invoke(createCrmDirectoryHandler,'seller-b','POST','kind=contacts',{accountId:account.id,name:'Wrong scope',email:null,phone:null},404,'b')
 const common={ownerMembershipId:'s',title:'Synthetic installation',nextAction:'QA proposal',nextActionAt:'2026-12-24T12:00:00Z'}
 const opp=await invoke(createPipelineHandler,'seller','POST','',{accountId:account.id,contactId:contact.id,...common},201)
 await invoke(createPipelineHandler,'seller','PATCH','id='+opp.id,{...common,expectedRevision:1,stage:'qualified',reason:'Discovery complete'})
 await invoke(createPipelineHandler,'seller','PATCH','id='+opp.id,{...common,expectedRevision:2,stage:'proposal',reason:'Quote requested'})
 const quote=await invoke(createQuoteHandler,'seller','POST','',{opportunityId:opp.id,currency:'CLP',validUntil:'2026-12-30T00:00:00Z',lines:[{description:'Initial draft',quantity:1,unitMinor:'3000'}]},201)
 await invoke(createQuoteHandler,'seller','PATCH','id='+quote.id,{expectedRevision:1,validUntil:'2026-12-30T00:00:00Z',lines:[{description:'Revised draft',quantity:3,unitMinor:'1500'}]})
 const acceptance={quoteId:quote.id,revision:2,acceptanceRef:'QA-accepted-reference',confirmed:true}
 await invoke(createQuoteAcceptanceHandler,'seller','POST','',{...acceptance,revision:1},409)
 await invoke(createQuoteAcceptanceHandler,'seller','POST','',{...acceptance,confirmed:false},400)
 const order=await invoke(createQuoteAcceptanceHandler,'seller','POST','',acceptance,201)
 expect(order).toMatchObject({quoteRevision:2,totalMinor:'4500',status:'confirmed'})
 expect(await invoke(createQuoteAcceptanceHandler,'seller','POST','',acceptance)).toEqual(order)
 await invoke(createQuoteAcceptanceHandler,'seller','POST','',{...acceptance,acceptanceRef:'Other'},409)
 const plan=await invoke(createWorkPlanningHandler,'operator','POST','id='+order.id,{expectedRevision:1,ownerMembershipId:'o',dueAt:'2026-12-29T00:00:00Z',tasks:[{title:'Synthetic installation',dueAt:'2026-12-28T00:00:00Z'}]})
 const taskId=plan.tasks[0].id,taskQuery='id='+order.id+'&taskId='+taskId,orderQuery='orderId='+order.id
 await invoke(createWorkPlanningHandler,'operator','PATCH',taskQuery,{expectedRevision:2,action:'assign',assigneeMembershipId:'o',reason:'Assignment'})
 await invoke(createWorkPlanningHandler,'operator','PATCH',taskQuery,{expectedRevision:3,action:'start',reason:'Start work'})
 const incident=await invoke(createWorkIncidentHandler,'operator','POST',orderQuery,{expectedRevision:4,title:'QA issue',reason:'Synthetic delay'},201)
 await invoke(createWorkPlanningHandler,'operator','PATCH',taskQuery,{expectedRevision:5,action:'complete',reason:'Blocked work'},409)
 await invoke(createWorkIncidentHandler,'operator','PATCH',orderQuery+'&incidentId='+incident.incidentId,{expectedRevision:5,resolution:'Synthetic recovery'})
 await invoke(createWorkEvidenceHandler,'operator','POST',orderQuery,{taskId,filename:'proof.txt',mimeType:'text/plain',content:'Synthetic proof'},201)
 await invoke(createWorkPlanningHandler,'operator','PATCH',taskQuery,{expectedRevision:6,action:'complete',reason:'Work fulfilled'})
 const submitted=await invoke(createWorkReviewHandler,'operator','POST',orderQuery,{expectedRevision:7,action:'submit',reason:'Ready for review'})
 expect(submitted.order.status).toBe('ready_review')
 expect((await invoke(createApprovalQueueHandler,'manager','GET','')).pending).toMatchObject([{kind:'work',resource_id:order.id,revision:8}])
 await invoke(createWorkReviewHandler,'operator','POST',orderQuery,{expectedRevision:8,action:'approve',reason:'Own work'},404)
 await invoke(createWorkReviewHandler,'manager-b','POST',orderQuery,{expectedRevision:8,action:'approve',reason:'Wrong tenant'},404,'b')
 const closed=await invoke(createWorkReviewHandler,'manager','POST',orderQuery,{expectedRevision:8,action:'approve',reason:'Independent review'})
 expect(closed.order).toMatchObject({status:'closed',revision:9})
 expect(closed.order.totalMinor).toBeUndefined()
 const approvals=await invoke(createApprovalQueueHandler,'manager','GET','');expect(approvals.pending).toEqual([]);expect(approvals.history).toMatchObject([{kind:'work',resource_id:order.id,decision:'approve',decided_by:'manager'}])
 const result=await withTenantTransaction(pool,session(),async sql=>({
  orders:(await sql.query('SELECT status,total_minor::text FROM operations_core.work_order WHERE opportunity_id=$1',[opp.id])).rows,
  stage:(await sql.query('SELECT stage FROM operations_core.crm_opportunity WHERE id=$1',[opp.id])).rows,
  tasks:(await sql.query('SELECT status FROM operations_core.work_task WHERE order_id=$1',[order.id])).rows,
  evidence:(await sql.query('SELECT id FROM operations_core.work_evidence WHERE order_id=$1',[order.id])).rows.length,
  approval:(await sql.query('SELECT decision,decided_by FROM operations_core.work_review_decision WHERE order_id=$1',[order.id])).rows
 }),now)
 expect(result).toEqual({orders:[{status:'closed',total_minor:'4500'}],stage:[{stage:'won'}],tasks:[{status:'done'}],evidence:1,approval:[{decision:'approve',decided_by:'manager'}]})
 await invoke(createWorkReviewHandler,'manager-b','GET',orderQuery,undefined,404,'b')
})
