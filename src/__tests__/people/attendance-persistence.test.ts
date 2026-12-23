// @vitest-environment node
import {PGlite} from '@electric-sql/pglite'
import {beforeAll,afterAll,it,describe,expect} from 'vitest'
import {randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {createAttendanceHandler,allowedMark} from '../../lib/server/people-attendance'
import type {ApiDependencies} from '../../lib/server/core-api'
import {createTerminalAttendanceHandler,type TerminalDeps,type VerifiedAlternative} from '../../lib/server/terminal-attendance'
import {withTenantTransaction} from '../../lib/server/tenant-transaction'
let db:PGlite,pool:ApiDependencies['pool']
const now=()=>new Date('2026-12-23T06:00Z')
const session=(subject='person-a',org='a')=>({subject,activeOrganizationId:org,expiresAt:'2026-12-23T09:00Z',revoked:false})
const mark=(action:string,extra:Record<string,unknown>={},site='sa',origin='https://qa.invalid',key:string=randomUUID())=>new Request('https://qa.invalid/attendance?siteId='+site,{method:'POST',headers:{origin,'content-type':'application/json','idempotency-key':key},body:JSON.stringify({action,confirmed:true,claimedDeviceAt:'2026-12-23T05:59:58.000Z',...extra})})
const h=(subject='person-a',org='a')=>createAttendanceHandler({sessions:{readVerifiedSession:async()=>session(subject,org)},pool,now,allowedOrigin:'https://qa.invalid'})
beforeAll(async()=>{
 db=new PGlite()
 for(const name of ['001_core.sql','002_member_invitation.sql','003_audit_pagination.sql','004_people_directory.sql','005_people_schedule.sql','006_people_attendance.sql','007_attendance_idempotency.sql','008_terminal_attendance.sql','009_attendance_sync_metadata.sql'])await db.exec(readFileSync('db/migrations/'+name,'utf8'))
 await db.exec(`CREATE ROLE attendance_qa NOLOGIN NOSUPERUSER NOBYPASSRLS;
 GRANT USAGE ON SCHEMA operations_core TO attendance_qa;
 GRANT SELECT,UPDATE ON operations_core.organization,operations_core.site,operations_core.membership,operations_core.membership_site,operations_core.employee TO attendance_qa;
 GRANT SELECT,INSERT ON operations_core.attendance_event,operations_core.audit_event TO attendance_qa;
 INSERT INTO operations_core.organization(id,name) VALUES('a','A'),('b','B');
 INSERT INTO operations_core.site(organization_id,id,name) VALUES('a','sa','A1'),('a','sa2','A2'),('b','sb','B');
 INSERT INTO operations_core.membership(organization_id,id,subject,role) VALUES('a','ma','person-a','employee'),('a','ma2','person-a2','employee'),('a','unlinked','person-unlinked','employee'),('b','mb','person-b','employee');
 INSERT INTO operations_core.membership_site(organization_id,membership_id,site_id) VALUES('a','ma','sa'),('a','ma2','sa'),('a','unlinked','sa'),('b','mb','sb');
 INSERT INTO operations_core.employee(organization_id,id,site_id,employee_code,display_name,membership_id) VALUES('a','ea','sa','1','Synthetic A','ma'),('a','ea2','sa','2','Synthetic A2','ma2'),('b','eb','sb','1','Synthetic B','mb');
 SET ROLE attendance_qa;`)
 pool={connect:async()=>({query:<T>(q:string,p?:readonly unknown[])=>db.query<T>(q,p?[...p]:undefined),release:async()=>{}})}
},30000)
afterAll(async()=>db?.close())
describe('persistent explicit attendance',()=>{
 it('stores four valid actions in order, independently of the device-claimed time',async()=>{
  const a=h()
  expect((await a(mark('out'))).status).toBe(409)
  for(const [i,action] of ['in','break_start','break_end','out'].entries()){
   const res=await a(mark(action))
   expect(res.status).toBe(201)
   expect((await res.json()).data).toMatchObject({sequence:i+1,action,employeeId:'ea',source:'session',claimedDeviceAt:'2026-12-23T05:59:58.000Z',receivedAt:'2026-12-23T06:00:00.000Z'})
  }
  const evidence=await withTenantTransaction(pool,session(),async sql=>({
   events:(await sql.query('SELECT action,sequence FROM operations_core.attendance_event ORDER BY sequence')).rows,
   audit:(await sql.query("SELECT id FROM operations_core.audit_event WHERE resource_type='attendance_event'")).rows,
  }),now)
  expect(evidence.events).toHaveLength(4);expect(evidence.audit).toHaveLength(4)
 })
 it('rejects invalid states and unconfirmed or spoofed requests',async()=>{
  expect(allowedMark('break_start','out')).toBe(false)
  expect((await h('person-a2')(mark('break_start'))).status).toBe(409)
  expect((await h('person-a2')(mark('in',{confirmed:false}))).status).toBe(400)
  expect((await h('person-a2')(mark('in',{employeeId:'ea'}))).status).toBe(400)
  expect((await h('person-a2')(mark('in',{claimedDeviceAt:'2026-12-22T00:00:00Z'}))).status).toBe(400)
  expect((await h('person-a2')(mark('in',{},'sa','https://other.invalid'))).status).toBe(403)
 })
 it('denies absent employee or unauthorized cross-site and tenant selection',async()=>{
  expect((await h('person-unlinked')(mark('in'))).status).toBe(404)
  expect((await h()(mark('in',{},'sb'))).status).toBe(404)
  expect((await h()(mark('in',{},'sa2'))).status).toBe(404)
  const b=await h('person-b','b')(mark('in',{},'sb'));expect(b.status).toBe(201)
  const rows=await withTenantTransaction(pool,session('person-b','b'),sql=>sql.query('SELECT employee_id FROM operations_core.attendance_event'),now)
  expect(rows.rows).toEqual([{employee_id:'eb'}])
 })
 it('replays exact request after later marks and recovers receipt in a new request',async()=>{
  const a=h(),key=randomUUID()
  const first=await a(mark('in',{},'sa','https://qa.invalid',key))
  expect(first.status).toBe(201);const original=await first.json()
  const out=await a(mark('out'));expect(out.status).toBe(201)
  const retry=await a(mark('in',{},'sa','https://qa.invalid',key))
  expect(retry.status).toBe(200);expect(await retry.json()).toEqual(original)
  const later=createAttendanceHandler({sessions:{readVerifiedSession:async()=>session()},pool,now:()=>new Date('2026-12-23T06:20Z'),allowedOrigin:'https://qa.invalid'})
  const delayed=await later(mark('in',{},'sa','https://qa.invalid',key))
  expect(delayed.status).toBe(200);expect(await delayed.json()).toEqual(original)
  const get=new Request('https://qa.invalid/attendance?siteId=sa&requestKey='+key)
  expect(await (await a(get)).json()).toEqual(original)
  expect((await h('person-a2')(get)).status).toBe(404)
  expect((await a(mark('out',{},'sa','https://qa.invalid',key))).status).toBe(409)
  expect((await a(mark('in',{claimedDeviceAt:null},'sa','https://qa.invalid',key))).status).toBe(409)
  const count=await withTenantTransaction(pool,session(),async sql=>({
   events:(await sql.query('SELECT id FROM operations_core.attendance_event WHERE request_key=$1',[key])).rows,
   audit:(await sql.query('SELECT id FROM operations_core.audit_event WHERE resource_id=$1',[original.data.id])).rows,
  }),now)
  expect(count.events).toHaveLength(1);expect(count.audit).toHaveLength(1)
 })
 it('requires a well-formed idempotency key',async()=>{
  expect((await h()(mark('in',{},'sa','https://qa.invalid','short'))).status).toBe(400)
  expect((await h()(new Request('https://qa.invalid/attendance?siteId=sa',{method:'POST',headers:{origin:'https://qa.invalid','content-type':'application/json'},body:JSON.stringify({action:'in',confirmed:true,claimedDeviceAt:null})}))).status).toBe(400)
 })
 it('denies updates/deletes to stored event rows',async()=>{
  await expect(withTenantTransaction(pool,session(),sql=>sql.query("UPDATE operations_core.attendance_event SET action='out'"),now)).rejects.toThrow()
  await expect(withTenantTransaction(pool,session(),sql=>sql.query('DELETE FROM operations_core.attendance_event'),now)).rejects.toThrow()
 })
 it('requires break end before exit and rejects double entry',async()=>{
  const a=h('person-a2')
  expect((await a(mark('in'))).status).toBe(201)
  expect((await a(mark('in'))).status).toBe(409)
  expect((await a(mark('break_start'))).status).toBe(201)
  expect((await a(mark('out'))).status).toBe(409)
  expect((await a(mark('break_end'))).status).toBe(201)
  expect((await a(mark('out'))).status).toBe(201)
 })
})

describe('terminal alternative credential boundary (synthetic authorities)',()=>{
 const terminal={deviceId:'terminal-a',organizationId:'a',siteId:'sa',expiresAt:'2026-12-23T07:00Z',active:true}
 const proof:VerifiedAlternative={subject:'person-a',employeeId:'ea',organizationId:'a',siteId:'sa',deviceId:'terminal-a',method:'code',expiresAt:'2026-12-23T06:01Z',revoked:false}
 const deps:()=>TerminalDeps=()=>({pool,now,allowedOrigin:'https://qa.invalid',terminalAuthority:{readVerifiedTerminal:async()=>terminal},verifier:{verify:async input=>input.credential==='fixture-only'?{...proof,method:input.method}:null}})
 const req=(action:string,extra:Record<string,unknown>={},key:string=randomUUID())=>new Request('https://qa.invalid/terminal',{method:'POST',headers:{origin:'https://qa.invalid','content-type':'application/json','idempotency-key':key},body:JSON.stringify({method:'code',credential:'fixture-only',selectedEmployeeId:'ea',action,confirmed:true,claimedDeviceAt:null,...extra})})
 it('denies unknown device, bad credential, mismatched profile, stale proof and no confirmation',async()=>{
  const d=deps()
  expect((await createTerminalAttendanceHandler({...d,terminalAuthority:{readVerifiedTerminal:async()=>null}})(req('in'))).status).toBe(401)
  const handler=createTerminalAttendanceHandler(d)
  expect((await handler(req('in',{credential:'wrong'}))).status).toBe(401)
  expect((await handler(req('in',{selectedEmployeeId:'ea2'}))).status).toBe(401)
  expect((await handler(req('in',{confirmed:false}))).status).toBe(400)
  expect((await createTerminalAttendanceHandler({...d,verifier:{verify:async()=>({...proof,expiresAt:'2026-12-23T05:59Z'})}})(req('in'))).status).toBe(401)
  expect((await createTerminalAttendanceHandler({...d,verifier:{verify:async()=>({...proof,deviceId:'other'})}})(req('in'))).status).toBe(401)
 })
 it('binds verified alternative to current employee and records terminal provenance once',async()=>{
  const handler=createTerminalAttendanceHandler(deps()),key=randomUUID()
  const spoof=await createTerminalAttendanceHandler({...deps(),verifier:{verify:async()=>({...proof,subject:'person-a2'})}})(req('in'))
  expect(spoof.status).toBe(404)
  const first=await handler(req('in',{},key));expect(first.status).toBe(201)
  const data=await first.json();expect(data.data).toMatchObject({employeeId:'ea',siteId:'sa',source:'terminal_code',terminalId:'terminal-a'})
  const replay=await handler(req('in',{},key));expect(replay.status).toBe(200);expect(await replay.json()).toEqual(data)
  const out=await handler(req('out',{method:'qr',selectedEmployeeId:null}));expect(out.status).toBe(201)
  expect((await out.json()).data).toMatchObject({source:'terminal_qr',terminalId:'terminal-a'})
 })
})
