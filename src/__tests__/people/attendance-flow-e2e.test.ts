// @vitest-environment node
import {PGlite} from '@electric-sql/pglite'
import {beforeAll,afterAll,describe,it,expect} from 'vitest'
import {readFileSync,readdirSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {createMemberHandlers} from '../../lib/server/membership-admin'
import {createPeopleDirectoryHandler} from '../../lib/server/people-directory'
import {createScheduleHandler} from '../../lib/server/people-schedule'
import {createAttendanceHandler} from '../../lib/server/people-attendance'
import {createTerminalAttendanceHandler,type TerminalDeps} from '../../lib/server/terminal-attendance'
import {createAttendanceHistoryHandler} from '../../lib/server/attendance-history'
import {createCorrectionHandler} from '../../lib/server/attendance-corrections'
import {createAttendanceReportHandler} from '../../lib/server/attendance-report'
import {prepareConfirmedMark,deliverPendingMark,type PendingMark} from '../../lib/operations/pending-mark'
import type {ApiDependencies} from '../../lib/server/core-api'
let db:PGlite,pool:ApiDependencies['pool']
const now=()=>new Date('2026-12-23T06:00Z')
const deps=(subject:string,org='a')=>({sessions:{readVerifiedSession:async()=>({subject,activeOrganizationId:org,expiresAt:'2026-12-23T09:00Z',revoked:false})},pool,now,allowedOrigin:'https://qa.invalid'})
function request(method:string,path:string,body?:unknown,key?:string){
 return new Request('https://qa.invalid/'+path,{method,headers:{origin:'https://qa.invalid','content-type':'application/json',...(key?{'idempotency-key':key}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})})
}
const member=(sub:string)=>createMemberHandlers({...deps(sub),directory:{resolveSubject:async()=> 'new-person'}})
const send=(handler:ReturnType<typeof createAttendanceHandler>)=>(m:PendingMark)=>handler(request('POST','attendance?siteId='+m.siteId,{action:m.action,confirmed:m.confirmed,claimedDeviceAt:m.claimedDeviceAt},m.requestKey))
beforeAll(async()=>{
 db=new PGlite()
 for(const name of readdirSync('db/migrations').filter(x=>x.endsWith('.sql')).sort())await db.exec(readFileSync('db/migrations/'+name,'utf8'))
 await db.exec(`CREATE ROLE flow_qa NOLOGIN NOSUPERUSER NOBYPASSRLS;
 GRANT USAGE ON SCHEMA operations_core TO flow_qa;
 GRANT SELECT,INSERT,UPDATE ON operations_core.organization,operations_core.site,operations_core.membership,operations_core.membership_invitation,operations_core.employee TO flow_qa;
 GRANT SELECT,INSERT,UPDATE,DELETE ON operations_core.membership_site TO flow_qa;
 GRANT SELECT,INSERT ON operations_core.shift_revision,operations_core.attendance_event,operations_core.attendance_correction_request,operations_core.attendance_correction_decision,operations_core.verification_consent_event,operations_core.audit_event TO flow_qa;
 INSERT INTO operations_core.organization(id,name) VALUES('a','QA A'),('b','QA B');
 INSERT INTO operations_core.site(organization_id,id,name) VALUES('a','sa','QA Site'),('b','sb','Other Site');
 INSERT INTO operations_core.membership(organization_id,id,subject,role,organization_wide) VALUES('a','oa','owner-a','owner',true),('a','ha','hr-a','hr',true),('b','hb','hr-b','hr',true);
 SET ROLE flow_qa;`)
 pool={connect:async()=>({query:<T>(q:string,p?:readonly unknown[])=>db.query<T>(q,p?[...p]:undefined),release:async()=>{}})}
},30000)
afterAll(async()=>db?.close())
describe('full synthetic People/Access journey against one embedded database',()=>{
 it('invites, links, schedules, verifies terminal, recovers network loss, corrects and reconciles',async()=>{
  const invite=await member('owner-a').invite(request('POST','members',{inviteeRef:'qa-person',role:'employee',organizationWide:false,siteIds:['sa'],expiresAt:null}))
  expect(invite.status).toBe(201);const invitation=(await invite.json()).data
  expect((await member('new-person').accept(request('POST','accept',{invitationId:invitation.invitationId}))).status).toBe(200)
  const created=await createPeopleDirectoryHandler(deps('hr-a'))(request('POST','people?siteId=sa',{code:'QA-1',displayName:'Synthetic tester',membershipId:invitation.id}))
  expect(created.status).toBe(201);const employee=(await created.json()).data
  const shift=await createScheduleHandler(deps('hr-a'))(request('POST','shifts?siteId=sa',{employeeId:employee.id,startsAt:'2026-12-23T05:00:00Z',endsAt:'2026-12-23T13:00:00Z',breaks:[]}))
  expect(shift.status).toBe(201)
  const history=createAttendanceHistoryHandler(deps('new-person'))
  const range='&from=2026-12-23T00:00:00Z&to=2026-12-24T00:00:00Z'
  expect((await (await history(request('GET','history?mode=self&siteId=sa'+range))).json()).data.events).toEqual([])
  const terminal={deviceId:'qa-terminal',organizationId:'a',siteId:'sa',expiresAt:'2026-12-23T08:00Z',active:true}
  const tdeps:TerminalDeps={pool,now,allowedOrigin:'https://qa.invalid',terminalAuthority:{readVerifiedTerminal:async()=>terminal},
   verifier:{verify:async input=>input.credential==='fixture-only'?{subject:'new-person',employeeId:employee.id,organizationId:'a',siteId:'sa',deviceId:'qa-terminal',method:input.method,expiresAt:'2026-12-23T06:01Z',revoked:false}:null}}
  const terminalHandler=createTerminalAttendanceHandler(tdeps)
  const key=randomUUID(),mark={method:'code',credential:'fixture-only',selectedEmployeeId:employee.id,action:'in',confirmed:true,claimedDeviceAt:null}
  expect((await terminalHandler(request('POST','terminal',{...mark,credential:'bad'},key))).status).toBe(401)
  expect((await terminalHandler(request('POST','terminal',{...mark,confirmed:false},key))).status).toBe(400)
  const entry=await terminalHandler(request('POST','terminal',mark,key));expect(entry.status).toBe(201);const receipt=(await entry.json()).data
  // Simulate one loss before server and another loss after a committed write.
  const self=createAttendanceHandler(deps('new-person'))
  const pending=prepareConfirmedMark({requestKey:randomUUID(),siteId:'sa',action:'break_start',claimedDeviceAt:null})
  const lostBefore=await deliverPendingMark(pending,async()=>{throw new Error('offline before request')})
  expect(lostBefore).toEqual({state:'pending',mark:pending})
  const lostAfter=await deliverPendingMark(pending,async m=>{const result=await send(self)(m);expect(result.status).toBe(201);throw new Error('response lost after commit')})
  expect(lostAfter).toEqual({state:'pending',mark:pending})
  const recovered=await deliverPendingMark(pending,send(self));expect(recovered).toMatchObject({state:'accepted',receipt:{sequence:2,requestKey:pending.requestKey}})
  for(const action of ['break_end','out'] as const){
   const m=prepareConfirmedMark({requestKey:randomUUID(),siteId:'sa',action,claimedDeviceAt:null})
   expect((await deliverPendingMark(m,send(self))).state).toBe('accepted')
  }
  const hist=(await (await history(request('GET','history?mode=self&siteId=sa'+range))).json()).data
  expect(hist.events.map((x:{action:string})=>x.action)).toEqual(['in','break_start','break_end','out'])
  expect(hist.events.map((x:{sequence:number})=>x.sequence)).toEqual([1,2,3,4])
  const correction=await createCorrectionHandler(deps('new-person'))(request('POST','corrections?mode=self&siteId=sa&eventId='+receipt.id,{proposedAt:'2026-12-23T05:59:00Z',reason:'Synthetic reconciliation'}))
  expect(correction.status).toBe(201)
  const proposal=(await correction.json()).data
  const approve=await createCorrectionHandler(deps('hr-a'))(request('PATCH','corrections?mode=review&siteId=sa&id='+proposal.id,{decision:'approved',reason:'Synthetic evidence reviewed'}))
  expect(approve.status).toBe(200)
  const report=await createAttendanceReportHandler(deps('hr-a'))(request('GET','report?mode=review&siteId=sa'+range))
  expect(report.status).toBe(200);const {data}=await report.json()
  expect(data).toMatchObject({counts:{in:1,break_start:1,break_end:1,out:1},total:4,approvedCorrections:1})
  expect(data.events[0]).toMatchObject({eventId:receipt.id,receivedAt:'2026-12-23T06:00:00.000Z',approvedProposedAt:'2026-12-23T05:59:00.000Z'})
  const other=await createAttendanceReportHandler(deps('hr-b','b'))(request('GET','report?mode=review&siteId=sb'+range))
  expect((await other.json()).data.total).toBe(0)
 })
 it('does not treat HTTP errors or malformed response as accepted; key stays unchanged',async()=>{
  const mark=prepareConfirmedMark({requestKey:randomUUID(),siteId:'sa',action:'in',claimedDeviceAt:null})
  expect(await deliverPendingMark(mark,async()=>new Response('',{status:503}))).toEqual({state:'pending',mark})
  expect(await deliverPendingMark(mark,async()=>new Response('{}',{status:200}))).toEqual({state:'pending',mark})
  expect(await deliverPendingMark(mark,async()=>new Response('',{status:409}))).toEqual({state:'review',mark,status:409})
 })
})
