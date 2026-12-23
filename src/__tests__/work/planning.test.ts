// @vitest-environment node
import {PGlite} from '@electric-sql/pglite'
import {beforeAll,afterAll,it,expect,describe} from 'vitest'
import {readFileSync,readdirSync} from 'node:fs'
import {createWorkPlanningHandler} from '../../lib/server/work-planning'
import type {ApiDependencies} from '../../lib/server/core-api'
let db:PGlite,pool:ApiDependencies['pool']
const now=()=>new Date('2026-12-23T06:00Z')
const h=(subject='ops-a',org='a')=>createWorkPlanningHandler({sessions:{readVerifiedSession:async()=>({subject,activeOrganizationId:org,expiresAt:'2026-12-23T10:00Z',revoked:false})},pool,now,allowedOrigin:'https://qa.invalid'})
const req=(method:string,query:string,body?:unknown)=>new Request('https://qa.invalid/work?'+query,{method,headers:{origin:'https://qa.invalid','content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})})
const plan={expectedRevision:1,ownerMembershipId:'ma',dueAt:'2026-12-30T00:00:00Z',tasks:[{title:'Task 1',dueAt:'2026-12-28T00:00:00Z'},{title:'Task 2',dueAt:'2026-12-29T00:00:00Z'}]}
let tasks:string[]
beforeAll(async()=>{
 db=new PGlite()
 for(const name of readdirSync('db/migrations').filter(x=>x.endsWith('.sql')).sort())await db.exec(readFileSync('db/migrations/'+name,'utf8'))
 await db.exec(`CREATE ROLE work_qa NOLOGIN NOSUPERUSER NOBYPASSRLS;
 GRANT USAGE ON SCHEMA operations_core TO work_qa;
 GRANT SELECT,UPDATE ON operations_core.organization,operations_core.site,operations_core.membership,operations_core.membership_site,operations_core.work_order,operations_core.work_task TO work_qa;
 GRANT INSERT ON operations_core.work_task TO work_qa;
 GRANT SELECT,INSERT ON operations_core.work_order_history,operations_core.work_task_history,operations_core.audit_event TO work_qa;
 INSERT INTO operations_core.organization(id,name) VALUES('a','A'),('b','B');
 INSERT INTO operations_core.site(organization_id,id,name) VALUES('a','sa','A'),('a','sa2','A2'),('b','sb','B');
 INSERT INTO operations_core.membership(organization_id,id,subject,role,organization_wide) VALUES('a','ma','ops-a','operations',true),('a','ma2','ops-a2','operations',true),('a','ms','sales-a','sales',true),('a','other','ops-other','operations',false),('b','mb','ops-b','operations',true);
 INSERT INTO operations_core.membership_site(organization_id,membership_id,site_id) VALUES('a','other','sa2');
 INSERT INTO operations_core.crm_account(organization_id,id,site_id,name,name_key) VALUES('a','a1','sa','A1','a1');
 INSERT INTO operations_core.crm_opportunity(organization_id,id,site_id,account_id,owner_membership_id,title,stage,next_action,next_action_at) VALUES('a','opp','sa','a1','ms','Opp','won',NULL,NULL);
 INSERT INTO operations_core.crm_quote(organization_id,id,site_id,opportunity_id,currency) VALUES('a','q','sa','opp','CLP');
 INSERT INTO operations_core.crm_quote_version(organization_id,quote_id,revision,valid_until,total_minor,created_by) VALUES('a','q',1,'2026-12-30T00:00Z',100,'sales-a');
 INSERT INTO operations_core.work_order(organization_id,id,site_id,opportunity_id,account_id,quote_id,quote_revision,currency,total_minor) VALUES('a','w','sa','opp','a1','q',1,'CLP',100);
 INSERT INTO operations_core.work_order_history(organization_id,order_id,revision,status,actor_subject,reason) VALUES('a','w',1,'confirmed','sales-a','QA order');
 SET ROLE work_qa;`)
 pool={connect:async()=>({query:<T>(q:string,p?:readonly unknown[])=>db.query<T>(q,p?[...p]:undefined),release:async()=>{}})}
},30000)
afterAll(async()=>db?.close())
describe('work planning and assignments',()=>{
 it('rejects invalid due dates and unpermitted owner, then plans with tasks',async()=>{
  expect((await h()(req('POST','siteId=sa&id=w',{...plan,dueAt:'2026-12-27T00:00:00Z'}))).status).toBe(400)
  expect((await h()(req('POST','siteId=sa&id=w',{...plan,ownerMembershipId:'ms'}))).status).toBe(404)
  const res=await h()(req('POST','siteId=sa&id=w',plan));expect(res.status).toBe(200)
  const {data}=await res.json();expect(data.order).toMatchObject({status:'planned',revision:2,ownerMembershipId:'ma'})
  expect(data.order.totalMinor).toBeUndefined()
  tasks=data.tasks.map((t:{id:string})=>t.id)
 })
 it('assigns only in-scope operations members and rejects stale changes',async()=>{
  const p={expectedRevision:2,action:'assign',assigneeMembershipId:'ma2',reason:'Assign task'}
  expect((await h()(req('PATCH','siteId=sa&id=w&taskId='+tasks[0],{...p,assigneeMembershipId:'other'}))).status).toBe(404)
  expect((await h()(req('PATCH','siteId=sa&id=w&taskId='+tasks[0],p))).status).toBe(200)
  expect((await h()(req('PATCH','siteId=sa&id=w&taskId='+tasks[1],p))).status).toBe(409)
  expect((await h('ops-a2')(req('PATCH','siteId=sa&id=w&taskId='+tasks[0],{expectedRevision:3,action:'start',reason:'Too early'}))).status).toBe(409)
  expect((await h()(req('PATCH','siteId=sa&id=w&taskId='+tasks[0],{...p,expectedRevision:3,assigneeMembershipId:'ma',reason:'Reassign task'}))).status).toBe(200)
  expect((await h()(req('PATCH','siteId=sa&id=w&taskId='+tasks[0],{...p,expectedRevision:4,reason:'Reassign back'}))).status).toBe(200)
  const assigned=await h()(req('PATCH','siteId=sa&id=w&taskId='+tasks[1],{...p,expectedRevision:5,assigneeMembershipId:'ma'}))
  expect((await assigned.json()).data.order).toMatchObject({status:'assigned',revision:6})
 })
 it('only assigned operator starts/completes own task, never auto-closes order',async()=>{
  const body={expectedRevision:6,action:'start',reason:'Begin task'}
  expect((await h()(req('PATCH','siteId=sa&id=w&taskId='+tasks[0],body))).status).toBe(403)
  expect((await h('ops-a2')(req('PATCH','siteId=sa&id=w&taskId='+tasks[0],body))).status).toBe(200)
  const done=await h('ops-a2')(req('PATCH','siteId=sa&id=w&taskId='+tasks[0],{expectedRevision:7,action:'complete',reason:'Task done'}));expect((await done.json()).data.order.status).toBe('in_progress')
  expect((await h()(req('PATCH','siteId=sa&id=w&taskId='+tasks[1],{expectedRevision:8,action:'start',reason:'Begin task'}))).status).toBe(200)
  const last=await h()(req('PATCH','siteId=sa&id=w&taskId='+tasks[1],{expectedRevision:9,action:'complete',reason:'Task done'}))
  expect((await last.json()).data.order).toMatchObject({status:'in_progress',revision:10})
  const detail=(await (await h()(req('GET','siteId=sa&id=w'))).json()).data
  expect(detail.tasks.map((x:{status:string})=>x.status)).toEqual(['done','done']);expect(detail.history).toHaveLength(10)
 })
 it('enforces tenant and site scope and read-only sales role',async()=>{
  expect((await h('ops-b','b')(req('GET','siteId=sb&id=w'))).status).toBe(404)
  expect((await h('ops-other')(req('GET','siteId=sa&id=w'))).status).toBe(404)
  expect((await h('sales-a')(req('GET','siteId=sa&id=w'))).status).toBe(200)
  expect((await h('sales-a')(req('POST','siteId=sa&id=w',plan))).status).toBe(404)
 })
})
