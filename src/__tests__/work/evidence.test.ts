// @vitest-environment node
import {PGlite} from '@electric-sql/pglite'
import {beforeAll,afterAll,it,expect,describe} from 'vitest'
import {readFileSync,readdirSync} from 'node:fs'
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
let evidenceId:string
beforeAll(async()=>{
 db=new PGlite()
 for(const name of readdirSync('db/migrations').filter(x=>x.endsWith('.sql')).sort())await db.exec(readFileSync('db/migrations/'+name,'utf8'))
 await db.exec(`CREATE ROLE evidence_qa NOLOGIN NOSUPERUSER NOBYPASSRLS;
 GRANT USAGE ON SCHEMA operations_core TO evidence_qa;
 GRANT SELECT,UPDATE ON operations_core.organization,operations_core.site,operations_core.membership,operations_core.membership_site,operations_core.work_order,operations_core.work_task,operations_core.work_incident TO evidence_qa;
 GRANT INSERT ON operations_core.work_incident TO evidence_qa;
 GRANT SELECT,INSERT ON operations_core.work_evidence,operations_core.work_order_history,operations_core.work_task_history,operations_core.audit_event TO evidence_qa;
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
describe('scoped evidence and incident handling',()=>{
 it('assignee uploads bounded text, metadata listing and safe download without code execution',async()=>{
  const res=await evidence()(req('POST','',attachment));expect(res.status).toBe(201)
  const {data}=await res.json();evidenceId=data.id
  expect(data.content).toBeUndefined();expect(data.content_digest).toMatch(/^[0-9a-f]{64}$/)
  const list=await evidence('manager-a')(req('GET'))
  expect((await list.json()).data.evidence[0].id).toBe(evidenceId)
  const file=await evidence('manager-a')(req('GET','&evidenceId='+evidenceId))
  expect(file.headers.get('content-disposition')).toBe('attachment; filename="qa-proof.txt"')
  expect(file.headers.get('x-content-type-options')).toBe('nosniff');expect(await file.text()).toBe(attachment.content)
 })
 it('rejects dangerous attachment, non-assignee upload and unauthorized reads',async()=>{
  for(const invalid of [{...attachment,mimeType:'text/html'},{...attachment,filename:'../bad.txt'},{...attachment,content:'x'.repeat(16385)}])expect((await evidence()(req('POST','',invalid))).status).toBe(400)
  expect((await evidence('other-op')(req('POST','',attachment))).status).toBe(403)
  expect((await evidence('sales-a')(req('GET','&evidenceId='+evidenceId))).status).toBe(404)
  expect((await evidence('ops-b','b')(req('GET','&evidenceId='+evidenceId,undefined,'sb'))).status).toBe(404)
 })
 it('does not let runtime alter or delete uploaded evidence',async()=>{
  const session={subject:'assignee',activeOrganizationId:'a',expiresAt:'2026-12-23T10:00Z',revoked:false}
  await expect(withTenantTransaction(pool,session,sql=>sql.query('UPDATE operations_core.work_evidence SET content=$1 WHERE id=$2',['changed',evidenceId]),now)).rejects.toThrow()
  await expect(withTenantTransaction(pool,session,sql=>sql.query('DELETE FROM operations_core.work_evidence WHERE id=$1',[evidenceId]),now)).rejects.toThrow()
 })
 it('blocks work while incidents remain open; only owner resolves and final resolution resumes prior state',async()=>{
  expect((await incident('other-op')(req('POST','',{expectedRevision:1,title:'Not assigned',reason:'Synthetic obstruction'}))).status).toBe(403)
  const open=await incident('assignee')(req('POST','',{expectedRevision:1,title:'Issue A',reason:'Synthetic obstruction'}))
  expect(open.status).toBe(201);const a=(await open.json()).data;expect(a.order).toMatchObject({status:'blocked',revision:2})
  const second=await incident()(req('POST','',{expectedRevision:2,title:'Issue B',reason:'Synthetic second obstruction'}));const b=(await second.json()).data;expect(b.order.status).toBe('blocked')
  expect((await createWorkPlanningHandler(deps('assignee'))(new Request('https://qa.invalid/work?siteId=sa&id=w&taskId=t1',{method:'PATCH',headers:{origin:'https://qa.invalid','content-type':'application/json'},body:JSON.stringify({expectedRevision:3,action:'complete',reason:'Done'})}))).status).toBe(409)
  expect((await incident('assignee')(req('PATCH','&incidentId='+a.incidentId,{expectedRevision:3,resolution:'Resolved by operator'}))).status).toBe(403)
  const first=await incident()(req('PATCH','&incidentId='+a.incidentId,{expectedRevision:3,resolution:'Resolved by owner'}))
  expect((await first.json()).data.order.status).toBe('blocked')
  const last=await incident()(req('PATCH','&incidentId='+b.incidentId,{expectedRevision:4,resolution:'All clear now'}))
  expect((await last.json()).data.order).toMatchObject({status:'in_progress',revision:5})
  const list=await incident('manager-a')(req('GET'));expect((await list.json()).data.incidents.map((x:{status:string})=>x.status)).toEqual(['resolved','resolved'])
 })
})
