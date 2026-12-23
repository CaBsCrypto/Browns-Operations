// @vitest-environment node
import {PGlite} from '@electric-sql/pglite'
import {beforeAll,afterAll,it,describe,expect} from 'vitest'
import {readFileSync,readdirSync} from 'node:fs'
import {createAttendanceHistoryHandler} from '../../lib/server/attendance-history'
import type {ApiDependencies} from '../../lib/server/core-api'
let db:PGlite,pool:ApiDependencies['pool']
const now=()=>new Date('2026-12-23T15:00Z')
const h=(subject='person-a',org='a')=>createAttendanceHistoryHandler({sessions:{readVerifiedSession:async()=>({subject,activeOrganizationId:org,expiresAt:'2026-12-24T00:00Z',revoked:false})},pool,now})
const range='&from=2026-12-23T00:00:00Z&to=2026-12-24T00:00:00Z'
const req=(query:string)=>new Request('https://qa.invalid/history?'+query+range)
beforeAll(async()=>{
 db=new PGlite()
 for(const name of readdirSync('db/migrations').filter(x=>x.endsWith('.sql')).sort())await db.exec(readFileSync('db/migrations/'+name,'utf8'))
 await db.exec(`CREATE ROLE history_qa NOLOGIN NOSUPERUSER NOBYPASSRLS;
 GRANT USAGE ON SCHEMA operations_core TO history_qa;
 GRANT SELECT,UPDATE ON operations_core.organization,operations_core.site,operations_core.membership,operations_core.membership_site TO history_qa;
 GRANT SELECT ON operations_core.employee,operations_core.attendance_event TO history_qa;
 INSERT INTO operations_core.organization(id,name) VALUES('a','A'),('b','B');
 INSERT INTO operations_core.site(organization_id,id,name) VALUES('a','sa','A'),('b','sb','B');
 INSERT INTO operations_core.membership(organization_id,id,subject,role,organization_wide) VALUES('a','ma','person-a','employee',false),('a','ma2','other-a','employee',false),('a','ha','hr-a','hr',true),('b','hb','hr-b','hr',true);
 INSERT INTO operations_core.membership_site(organization_id,membership_id,site_id) VALUES('a','ma','sa'),('a','ma2','sa');
 INSERT INTO operations_core.employee(organization_id,id,site_id,employee_code,display_name,membership_id) VALUES('a','ea','sa','1','Synthetic A','ma'),('a','ea2','sa','2','Synthetic A2','ma2'),('b','eb','sb','1','Synthetic B',NULL);
 INSERT INTO operations_core.attendance_event(organization_id,id,employee_id,site_id,sequence,action,source,claimed_device_at,received_at,synchronized_at,actor_subject) VALUES
 ('a','a1','ea','sa',1,'in','session','2026-12-23T06:00:00Z','2026-12-23T06:00:00Z','2026-12-23T06:00:01Z','person-a'),
 ('a','a2','ea','sa',2,'break_start','session','2026-12-23T05:59:00Z','2026-12-23T06:10:00Z','2026-12-23T06:15:00Z','person-a'),
 ('a','a3','ea','sa',3,'break_end','session',NULL,'2026-12-23T06:20:00Z',NULL,'person-a'),
 ('b','b1','eb','sb',1,'in','session',NULL,'2026-12-23T06:00:00Z','2026-12-23T05:59:00Z','person-b');
 SET ROLE history_qa;`)
 pool={connect:async()=>({query:<T>(q:string,p?:readonly unknown[])=>db.query<T>(q,p?[...p]:undefined),release:async()=>{}})}
},30000)
afterAll(async()=>db?.close())
describe('actual stored events and exception signals',()=>{
 it('self history preserves the three separate times and reports clock and sync issues',async()=>{
  const response=await h()(req('mode=self&siteId=sa'));expect(response.status).toBe(200)
  const {data}=await response.json()
  expect(data.events.map((e:{id:string})=>e.id)).toEqual(['a1','a2','a3'])
  expect(data.events[0]).toMatchObject({claimedDeviceAt:'2026-12-23T06:00:00.000Z',receivedAt:'2026-12-23T06:00:00.000Z',synchronizedAt:'2026-12-23T06:00:01.000Z',flags:[]})
  expect(data.events[1].flags).toEqual(['device_clock_skew','device_time_regressed','sync_delay'])
  expect(data.events[2]).toMatchObject({claimedDeviceAt:null,synchronizedAt:null,synchronization:'persisted_timestamp_unknown',flags:['device_time_unreported','sync_time_unavailable']})
 })
 it('reads bounded pages while retaining previous sequence context',async()=>{
  const first=await h()(req('mode=self&siteId=sa&limit=1'));const {data}=await first.json()
  expect(data.nextAfterSequence).toBe(1)
  const second=await h()(req('mode=self&siteId=sa&limit=1&afterSequence=1'))
  expect((await second.json()).data.events[0].flags).toContain('device_time_regressed')
 })
 it('enforces self and HR review access, tenant isolation and no inferred punches',async()=>{
  expect((await h()(req('mode=review&siteId=sa&employeeId=ea'))).status).toBe(404)
  expect((await h()(req('mode=self&siteId=sa&employeeId=ea2'))).status).toBe(400)
  const other=await h('other-a')(req('mode=self&siteId=sa'));expect((await other.json()).data.events).toEqual([])
  expect((await h('hr-a')(req('mode=review&siteId=sa&employeeId=eb'))).status).toBe(404)
  const b=await h('hr-b','b')(req('mode=review&siteId=sb&employeeId=eb'));expect((await b.json()).data.events[0].flags).toContain('sync_clock_regressed')
  const review=await h('hr-a')(req('mode=review&siteId=sa&employeeId=ea'));expect((await review.json()).data.events).toHaveLength(3)
 })
 it('rejects duplicate selectors and invalid dates/pages',async()=>{
  for(const q of ['mode=self&siteId=sa&siteId=sa','mode=self&siteId=sa&limit=101','mode=self&siteId=sa&afterSequence=-1','mode=self&siteId=sa&from=bad'])expect((await h()(req(q))).status).toBe(400)
 })
})
