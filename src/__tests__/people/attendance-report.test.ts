// @vitest-environment node
import {PGlite} from '@electric-sql/pglite'
import {beforeAll,afterAll,it,describe,expect} from 'vitest'
import {readFileSync,readdirSync} from 'node:fs'
import {createAttendanceReportHandler} from '../../lib/server/attendance-report'
import type {ApiDependencies} from '../../lib/server/core-api'
let db:PGlite,pool:ApiDependencies['pool']
const now=()=>new Date('2026-12-23T15:00Z')
const h=(subject='hr-a',org='a')=>createAttendanceReportHandler({sessions:{readVerifiedSession:async()=>({subject,activeOrganizationId:org,expiresAt:'2026-12-24T00:00Z',revoked:false})},pool,now})
const req=(q:string)=>new Request('https://qa.invalid/report?'+q+'&from=2026-12-23T00:00:00Z&to=2026-12-24T00:00:00Z')
beforeAll(async()=>{
 db=new PGlite()
 for(const name of readdirSync('db/migrations').filter(x=>x.endsWith('.sql')).sort())await db.exec(readFileSync('db/migrations/'+name,'utf8'))
 await db.exec(`CREATE ROLE report_qa NOLOGIN NOSUPERUSER NOBYPASSRLS;
 GRANT USAGE ON SCHEMA operations_core TO report_qa;
 GRANT SELECT,UPDATE ON operations_core.organization,operations_core.site,operations_core.membership,operations_core.membership_site TO report_qa;
 GRANT SELECT ON operations_core.employee,operations_core.attendance_event,operations_core.attendance_correction_request,operations_core.attendance_correction_decision TO report_qa;
 INSERT INTO operations_core.organization(id,name) VALUES('a','A'),('b','B'),('c','C');
 INSERT INTO operations_core.site(organization_id,id,name) VALUES('a','sa','A'),('b','sb','B'),('c','sc','C');
 INSERT INTO operations_core.membership(organization_id,id,subject,role,organization_wide) VALUES('a','ma','person-a','employee',false),('a','ma2','person-a2','employee',false),('a','ha','hr-a','hr',true),('b','hb','hr-b','hr',true),('c','hc','hr-c','hr',true);
 INSERT INTO operations_core.membership_site(organization_id,membership_id,site_id) VALUES('a','ma','sa'),('a','ma2','sa');
 INSERT INTO operations_core.employee(organization_id,id,site_id,employee_code,display_name,membership_id) VALUES
 ('a','ea','sa','P1','=1+1','ma'),('a','ea2','sa','P2','No marks','ma2'),('b','eb','sb','P3','Tenant B',NULL),('c','ec','sc','P4','Synthetic volume',NULL);
 INSERT INTO operations_core.attendance_event(organization_id,id,employee_id,site_id,sequence,action,source,received_at,actor_subject) VALUES
 ('a','e1','ea','sa',1,'in','session','2026-12-23T06:00:00Z','person-a'),
 ('a','e2','ea','sa',2,'break_start','session','2026-12-23T06:10:00Z','person-a'),
 ('a','e3','ea','sa',3,'break_end','session','2026-12-23T06:20:00Z','person-a'),
 ('a','e4','ea','sa',4,'out','session','2026-12-23T07:00:00Z','person-a'),
 ('b','eb1','eb','sb',1,'in','session','2026-12-23T06:00:00Z','person-b');
 INSERT INTO operations_core.attendance_correction_request(organization_id,id,event_id,employee_id,site_id,requested_by,proposed_at,reason)
 VALUES('a','r1','e1','ea','sa','person-a','2026-12-23T05:59:00Z','Review time'),('a','r2','e1','ea','sa','person-a','2026-12-23T05:58:00Z','Old rejected proposal'),('a','r3','e2','ea','sa','person-a','2026-12-23T06:09:00Z','Pending proposal');
 INSERT INTO operations_core.attendance_correction_decision(organization_id,request_id,decided_by,decision,reason) VALUES
 ('a','r1','hr-a','approved','Evidence reviewed'),('a','r2','hr-a','rejected','Evidence insufficient');
 INSERT INTO operations_core.attendance_event(organization_id,id,employee_id,site_id,sequence,action,source,received_at,actor_subject)
 SELECT 'c','vol-'||i,'ec','sc',i,CASE WHEN i%2=1 THEN 'in' ELSE 'out' END,'session','2026-12-23T06:00:00Z','synthetic-volume' FROM generate_series(1,5001) i;
 SET ROLE report_qa;`)
 pool={connect:async()=>({query:<T>(q:string,p?:readonly unknown[])=>db.query<T>(q,p?[...p]:undefined),release:async()=>{}})}
},30000)
afterAll(async()=>db?.close())
describe('attendance reconciliation export',()=>{
 it('counts exactly four stored actions and projects only approved corrections separately',async()=>{
  const res=await h()(req('mode=review&siteId=sa'));expect(res.status).toBe(200);const {data}=await res.json()
  expect(data).toMatchObject({basis:'server_received_at',counts:{in:1,break_start:1,break_end:1,out:1},total:4,approvedCorrections:1,pendingCorrections:1,rejectedCorrections:1})
  expect(data.events[0]).toMatchObject({eventId:'e1',receivedAt:'2026-12-23T06:00:00.000Z',approvedProposedAt:'2026-12-23T05:59:00.000Z',reportTime:'2026-12-23T05:59:00.000Z',correctionId:'r1'})
  expect(data.events[1]).toMatchObject({eventId:'e2',approvedProposedAt:null,reportTime:'2026-12-23T06:10:00.000Z'})
  expect(JSON.stringify(data)).not.toContain('Evidence reviewed')
 })
 it('exports safe CSV and original/corrected timestamps, with no formula evaluation string',async()=>{
  const res=await h()(req('mode=review&siteId=sa&format=csv'));expect(res.status).toBe(200)
  expect(res.headers.get('content-type')).toContain('text/csv');expect(res.headers.get('cache-control')).toBe('no-store')
  const body=await res.text();expect(body).toContain('receivedAt');expect(body).toContain('approvedProposedAt');expect(body).toContain('"\'=1+1"')
  expect(body.trim().split('\r\n')).toHaveLength(5)
 })
 it('isolates self and HR exports by tenant, no marks invented for employee without events',async()=>{
  expect((await h('person-a')(req('mode=review&siteId=sa&format=csv'))).status).toBe(404)
  expect((await h('person-a')(req('mode=self&siteId=sa&employeeId=ea2'))).status).toBe(400)
  expect((await (await h('person-a2')(req('mode=self&siteId=sa'))).json()).data.total).toBe(0)
  expect((await (await h('person-a')(req('mode=self&siteId=sa'))).json()).data.total).toBe(4)
  expect((await h()(req('mode=review&siteId=sa&employeeId=eb'))).status).toBe(404)
  expect((await (await h('hr-b','b')(req('mode=review&siteId=sb'))).json()).data.events[0].eventId).toBe('eb1')
 })
 it('does not silently truncate over-limit totals',async()=>{
  const response=await h('hr-c','c')(req('mode=review&siteId=sc'))
  expect(response.status).toBe(413)
 })
 it('rejects invalid format, repeated selector or unbounded range',async()=>{
  expect((await h()(req('mode=review&siteId=sa&format=pdf'))).status).toBe(400)
  expect((await h()(req('mode=review&siteId=sa&siteId=sb'))).status).toBe(400)
  expect((await h()(new Request('https://qa.invalid/report?mode=review&siteId=sa&from=2026-01-01T00:00:00Z&to=2026-12-24T00:00:00Z'))).status).toBe(400)
 })
})
