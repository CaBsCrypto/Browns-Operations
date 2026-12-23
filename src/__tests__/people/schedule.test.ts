// @vitest-environment node
import {PGlite} from '@electric-sql/pglite'
import {beforeAll,afterAll,it,expect,describe} from 'vitest'
import {readFileSync} from 'node:fs'
import {createScheduleHandler} from '../../lib/server/people-schedule'
import type {ApiDependencies} from '../../lib/server/core-api'
import {withTenantTransaction} from '../../lib/server/tenant-transaction'
let db:PGlite,pool:ApiDependencies['pool']
const now=()=>new Date('2026-12-23T06:00Z')
const session=(subject='hr-a',org='a')=>({subject,activeOrganizationId:org,expiresAt:'2026-12-24T00:00Z',revoked:false})
const h=(subject='hr-a',org='a')=>createScheduleHandler({sessions:{readVerifiedSession:async()=>session(subject,org)},pool,now,allowedOrigin:'https://qa.invalid'})
const req=(method:string,query:string,body?:unknown)=>new Request('https://qa.invalid/shifts?'+query,{method,headers:{origin:'https://qa.invalid','content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})})
const plan={employeeId:'ea',startsAt:'2026-12-23T22:00:00-03:00',endsAt:'2026-12-24T06:00:00-03:00',breaks:[{startsAt:'2026-12-24T02:00:00-03:00',endsAt:'2026-12-24T02:30:00-03:00'}]}
let shiftId:string
beforeAll(async()=>{
 db=new PGlite()
 for(const name of ['001_core.sql','002_member_invitation.sql','003_audit_pagination.sql','004_people_directory.sql','005_people_schedule.sql'])await db.exec(readFileSync('db/migrations/'+name,'utf8'))
 await db.exec(`CREATE ROLE shift_qa NOLOGIN NOSUPERUSER NOBYPASSRLS;
 GRANT USAGE ON SCHEMA operations_core TO shift_qa;
 GRANT SELECT,UPDATE ON operations_core.organization,operations_core.site,operations_core.membership,operations_core.membership_site,operations_core.employee TO shift_qa;
 GRANT SELECT,INSERT ON operations_core.shift_revision,operations_core.audit_event TO shift_qa;
 INSERT INTO operations_core.organization(id,name) VALUES('a','A'),('b','B');
 INSERT INTO operations_core.site(organization_id,id,name,timezone) VALUES('a','sa','A1','America/Santiago'),('a','sa2','A2','America/New_York'),('b','sb','B','America/Santiago');
 INSERT INTO operations_core.membership(organization_id,id,subject,role,organization_wide) VALUES('a','ha','hr-a','hr',true),('b','hb','hr-b','hr',true),('a','hs','scope','hr',false);
 INSERT INTO operations_core.membership_site(organization_id,membership_id,site_id) VALUES('a','hs','sa2');
 INSERT INTO operations_core.employee(organization_id,id,site_id,employee_code,display_name) VALUES('a','ea','sa','1','Synthetic A'),('a','ea2','sa2','2','Synthetic A2'),('b','eb','sb','1','Synthetic B');
 SET ROLE shift_qa;`)
 pool={connect:async()=>({query:<T>(q:string,p?:readonly unknown[])=>db.query<T>(q,p?[...p]:undefined),release:async()=>{}})}
},30000)
afterAll(async()=>db?.close())
describe('planned shifts with explicit instant and site timezone',()=>{
 it('creates overnight plan preserving site timezone, local dates and breaks',async()=>{
  const res=await h()(req('POST','siteId=sa',plan));expect(res.status).toBe(201);const {data}=await res.json();shiftId=data.id
  expect(data).toMatchObject({revision:1,timezone:'America/Santiago',startsAt:'2026-12-24T01:00:00.000Z',endsAt:'2026-12-24T09:00:00.000Z',startLocal:{date:'2026-12-23',time:'22:00:00'},endLocal:{date:'2026-12-24',time:'06:00:00'},breaks:[{startsAt:'2026-12-24T05:00:00.000Z',endsAt:'2026-12-24T05:30:00.000Z'}]})
 })
 it('rejects overlap, invalid local-only timestamp and outside/overlapping breaks',async()=>{
  expect((await h()(req('POST','siteId=sa',plan))).status).toBe(409)
  for(const invalid of [{...plan,startsAt:'2026-12-23T22:00:00'},{...plan,breaks:[{startsAt:'2026-12-22T00:00:00Z',endsAt:'2026-12-22T01:00:00Z'}]},{...plan,breaks:[plan.breaks[0],plan.breaks[0]]}])expect((await h()(req('POST','siteId=sa',invalid))).status).toBe(400)
 })
 it('preserves revision history and rejects stale writes',async()=>{
  const update={expectedRevision:1,startsAt:'2026-12-24T02:00:00Z',endsAt:'2026-12-24T10:00:00Z',breaks:[]}
  expect((await h()(req('PATCH','siteId=sa&id='+shiftId,update))).status).toBe(200)
  expect((await h()(req('PATCH','siteId=sa&id='+shiftId,update))).status).toBe(409)
  const response=await h()(req('GET','siteId=sa&id='+shiftId));expect((await response.json()).data.shifts.map((s:{revision:number})=>s.revision)).toEqual([2,1])
  const list=await h()(req('GET','siteId=sa&from=2026-12-24T00:00:00Z&to=2026-12-25T00:00:00Z'))
  expect((await list.json()).data.shifts.map((s:{revision:number})=>s.revision)).toEqual([2])
 })
 it('distinguishes repeated local hour at daylight-saving transition using explicit offsets',async()=>{
  const response=await h()(req('POST','siteId=sa2',{employeeId:'ea2',startsAt:'2026-11-01T01:15:00-04:00',endsAt:'2026-11-01T01:45:00-05:00',breaks:[]}))
  expect(response.status).toBe(201)
  const {data}=await response.json()
  expect(data).toMatchObject({startLocal:{date:'2026-11-01',time:'01:15:00',offset:'GMT-04:00'},endLocal:{date:'2026-11-01',time:'01:45:00',offset:'GMT-05:00'}})
  expect(Date.parse(data.endsAt)-Date.parse(data.startsAt)).toBe(90*60_000)
 })
 it('enforces tenant and site scope',async()=>{
  expect((await h('scope')(req('POST','siteId=sa',plan))).status).toBe(404)
  expect((await h('hr-b','b')(req('GET','siteId=sb&id='+shiftId))).status).toBe(404)
  expect((await h()(req('POST','siteId=sa',{...plan,employeeId:'eb'}))).status).toBe(404)
 })
 it('cancels by appending a revision, frees overlap but does not alter originals',async()=>{
  expect((await h()(req('PATCH','siteId=sa&id='+shiftId,{expectedRevision:2,cancelled:true}))).status).toBe(200)
  const list=await h()(req('GET','siteId=sa&from=2026-12-24T00:00:00Z&to=2026-12-25T00:00:00Z'))
  expect((await list.json()).data.shifts).toEqual([])
  expect((await h()(req('POST','siteId=sa',plan))).status).toBe(201)
  await expect(withTenantTransaction(pool,session(),sql=>sql.query('DELETE FROM operations_core.shift_revision WHERE schedule_id=$1',[shiftId]),now)).rejects.toThrow()
 })
})
