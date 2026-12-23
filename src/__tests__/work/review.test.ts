// @vitest-environment node
import {PGlite} from '@electric-sql/pglite'
import {beforeAll,afterAll,it,expect,describe} from 'vitest'
import {readFileSync,readdirSync} from 'node:fs'
import {createWorkReviewHandler} from '../../lib/server/work-review'
import {createWorkEvidenceHandler,createWorkIncidentHandler} from '../../lib/server/work-evidence'
import {createWorkPlanningHandler} from '../../lib/server/work-planning'
import {withTenantTransaction} from '../../lib/server/tenant-transaction'
import type {ApiDependencies} from '../../lib/server/core-api'
let db:PGlite,pool:ApiDependencies['pool']
const now=()=>new Date('2026-12-23T06:00Z')
const deps=(subject='owner-op',org='a')=>({sessions:{readVerifiedSession:async()=>({subject,activeOrganizationId:org,expiresAt:'2026-12-23T10:00Z',revoked:false})},pool,now,allowedOrigin:'https://qa.invalid'})
const evidence=(subject='assignee',org='a')=>createWorkEvidenceHandler(deps(subject,org))
const incident=(subject='owner-op',org='a')=>createWorkIncidentHandler(deps(subject,org))
const req=(method:string,path='',body?:unknown,site='sa')=>new Request('https://qa.invalid/work?siteId='+site+'&orderId=w'+path,{method,headers:{origin:'https://qa.invalid','content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})})
const attachment={taskId:'t1',filename:'qa-proof.txt',mimeType:'text/plain',content:'Synthetic evidence only'}

beforeAll(async()=>{
 db=new PGlite()
 for(const name of readdirSync('db/migrations').filter(x=>x.endsWith('.sql')).sort())await db.exec(readFileSync('db/migrations/'+name,'utf8'))
 await db.exec(`CREATE ROLE evidence_qa NOLOGIN NOSUPERUSER NOBYPASSRLS;
 GRANT USAGE ON SCHEMA operations_core TO evidence_qa;
 GRANT SELECT,UPDATE ON operations_core.organization,operations_core.site,operations_core.membership,operations_core.membership_site,operations_core.work_order,operations_core.work_task,operations_core.work_incident TO evidence_qa;
 GRANT INSERT ON operations_core.work_incident TO evidence_qa;
 GRANT SELECT,INSERT ON operations_core.work_review_submission,operations_core.work_review_decision,operations_core.work_evidence,operations_core.work_order_history,operations_core.work_task_history,operations_core.audit_event TO evidence_qa;
 INSERT INTO operations_core.organization(id,name) VALUES('a','A'),('b','B');
 INSERT INTO operations_core.site(organization_id,id,name) VALUES('a','sa','A'),('b','sb','B');
 INSERT INTO operations_core.membership(organization_id,id,subject,role,organization_wide) VALUES('a','own','owner-op','operations',true),('a','as','assignee','operations',true),('a','other','other-op','operations',true),('a','sales','sales-a','sales',true),('a','manager','manager-a','manager',true),('b','mb','ops-b','operations',true);
 INSERT INTO operations_core.crm_account(organization_id,id,site_id,name,name_key) VALUES('a','a1','sa','A1','a1');
 INSERT INTO operations_core.crm_opportunity(organization_id,id,site_id,account_id,owner_membership_id,title,stage,next_action,next_action_at) VALUES('a','opp','sa','a1','sales','Opp','won',NULL,NULL);
 INSERT INTO operations_core.crm_quote(organization_id,id,site_id,opportunity_id,currency) VALUES('a','q','sa','opp','CLP');
 INSERT INTO operations_core.crm_quote_version(organization_id,quote_id,revision,valid_until,total_minor,created_by) VALUES('a','q',1,'2026-12-30T00:00Z',100,'sales-a');
 INSERT INTO operations_core.work_order(organization_id,id,site_id,opportunity_id,account_id,quote_id,quote_revision,currency,total_minor,status,owner_membership_id,due_at) VALUES('a','w','sa','opp','a1','q',1,'CLP',100,'in_progress','own','2026-12-30T00:00Z');
 INSERT INTO operations_core.work_task(organization_id,id,order_id,site_id,title,due_at,assignee_membership_id,status) VALUES('a','t1','w','sa','Task','2026-12-29T00:00Z','as','in_progress');
 SET ROLE evidence_qa;`)
 pool={connect:async()=>({query:<T>(q:string,p?:readonly unknown[])=>db.query<T>(q,p?[...p]:undefined),release:async()=>{}})}
},30000)
afterAll(async()=>db?.close())
const review=(subject='owner-op',org='a')=>createWorkReviewHandler(deps(subject,org))
const change=(action:string,expectedRevision:number,taskId?:string)=>req('POST','',{action,expectedRevision,reason:'Synthetic review reason',...(taskId?{taskId}:{})})
const task=(action:string,expectedRevision:number)=>createWorkPlanningHandler(deps('assignee'))(new Request('https://qa.invalid/work?siteId=sa&id=w&taskId=t1',{method:'PATCH',headers:{origin:'https://qa.invalid','content-type':'application/json'},body:JSON.stringify({expectedRevision,action,reason:'Synthetic task action'})}))
describe('independent order review',()=>{
 it('rejects incomplete task, wrong owner, sales and unreviewable work',async()=>{
  expect((await review()(change('submit',1))).status).toBe(409)
  expect((await review('assignee')(change('submit',1))).status).toBe(403)
  expect((await review('sales-a')(change('submit',1))).status).toBe(404)
  expect((await task('complete',1)).status).toBe(200)
  expect((await review()(change('submit',2))).status).toBe(409)
  expect((await evidence()(req('POST','',attachment))).status).toBe(201)
  expect((await incident()(req('POST','',{expectedRevision:2,title:'Issue',reason:'Synthetic issue'}))).status).toBe(201)
  expect((await review()(change('submit',3))).status).toBe(409)
  const incidents=(await (await incident()(req('GET'))).json()).data.incidents
  expect((await incident()(req('PATCH','&incidentId='+incidents[0].id,{expectedRevision:3,resolution:'Synthetic resolution'}))).status).toBe(200)
 })
 it('submits, separates manager decision, and rejects stale and cross-tenant requests',async()=>{
  const r=await review()(change('submit',4));expect(r.status).toBe(200);expect((await r.json()).data.order.status).toBe('ready_review')
  expect((await review()(change('approve',5))).status).toBe(404)
  expect((await review('manager-a')(change('approve',4))).status).toBe(409)
  expect((await review('ops-b','b')(req('POST','',{action:'approve',expectedRevision:5,reason:'Wrong tenant'},'sb'))).status).toBe(404)
  // Role change does not allow the assignee to approve their own work.
  await db.exec("RESET ROLE; UPDATE operations_core.membership SET role='manager' WHERE id='as'; SET ROLE evidence_qa;")
  expect((await review('assignee')(change('approve',5))).status).toBe(403)
  await db.exec("RESET ROLE; UPDATE operations_core.membership SET role='operations' WHERE id='as'; SET ROLE evidence_qa;")
  const reject=await review('manager-a')(change('reject',5,'t1'));expect(reject.status).toBe(200);expect((await reject.json()).data.order.status).toBe('in_progress')
 })
 it('requires new evidence after rejection, closes only via manager and retains prior review',async()=>{
  expect((await task('start',6)).status).toBe(200)
  expect((await task('complete',7)).status).toBe(200)
  expect((await review()(change('submit',8))).status).toBe(409)
  expect((await evidence()(req('POST','',attachment))).status).toBe(201)
  expect((await review()(change('submit',8))).status).toBe(200)
  const close=await review('manager-a')(change('approve',9));expect(close.status).toBe(200);expect((await close.json()).data.order.status).toBe('closed')
  const list=await review('manager-a')(req('GET'));expect((await list.json()).data.reviews.map((r:{decision:string})=>r.decision)).toEqual(['approve','reject'])
 })
 it('audited reopening resets only selected task and immutable decisions remain',async()=>{
  expect((await review('manager-a')(change('reopen',10,'missing'))).status).toBe(409)
  const r=await review('manager-a')(change('reopen',10,'t1'));expect(r.status).toBe(200);expect((await r.json()).data.order).toMatchObject({status:'in_progress',revision:11})
  expect((await review()(change('submit',11))).status).toBe(409)
  expect((await review('manager-a')(change('reopen',10,'t1'))).status).toBe(409)
  const session={subject:'manager-a',activeOrganizationId:'a',expiresAt:'2026-12-23T10:00Z',revoked:false}
  await expect(withTenantTransaction(pool,session,sql=>sql.query('DELETE FROM operations_core.work_review_decision WHERE order_id=$1',['w']),now)).rejects.toThrow()
  const history=await createWorkPlanningHandler(deps('manager-a'))(new Request('https://qa.invalid/work?siteId=sa&id=w'))
  expect((await history.json()).data.history[0]).toMatchObject({revision:11,status:'in_progress',reason:'reopen: Synthetic review reason'})
 })
})
