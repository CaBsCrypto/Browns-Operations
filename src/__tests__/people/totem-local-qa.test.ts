// @vitest-environment node
import {it,expect} from 'vitest'
import {allowLocalTotemQA,createLocalTotemFixture} from '../../lib/server/totem-local-qa'
import {GET,POST} from '../../app/api/totem/qa/route'
const input={method:'code',credential:'QA-1001',selectedEmployeeId:'qa-1001',action:'in',confirmed:true,claimedDeviceAt:null}
const request=(query='',method='GET',body?:unknown,key='qa-request-00000001',headers:Record<string,string>={})=>new Request('http://localhost:4488/api/totem/qa'+query,{method,headers:{host:'127.0.0.1:4488','x-forwarded-host':'127.0.0.1:4488','x-forwarded-for':'127.0.0.1',...(method==='POST'?{origin:'http://127.0.0.1:4488','content-type':'application/json','idempotency-key':key}:{}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})})
it('requires opted-in local development and exact mutation origin',async()=>{
 expect(allowLocalTotemQA(request(),'development','1')).toBe(true)
 expect(allowLocalTotemQA(request('','POST',input),'development','1')).toBe(true)
 expect(allowLocalTotemQA(request('','POST',input,'qa-request-00000001',{origin:'https://example.invalid'}),'development','1')).toBe(false)
 expect(allowLocalTotemQA(request('','POST',input,'qa-request-00000001',{'sec-fetch-site':'cross-site'}),'development','1')).toBe(false)
 expect(allowLocalTotemQA(request('','GET',undefined,'qa-request-00000001',{'x-forwarded-for':'203.0.113.1'}),'development','1')).toBe(false)
 expect(allowLocalTotemQA(request(),'production','1')).toBe(false)
 expect(allowLocalTotemQA(request(),'development','0')).toBe(false)
 expect((await GET(request())).status).toBe(503)
 expect((await POST(request('','POST',input))).status).toBe(503)
})
it('requires explicit confirmation and fixture proof, persists four transitions, recovers receipt, rejects bad states and scope',async()=>{
 const fixture=await createLocalTotemFixture()
 const mark=(action:string,key:string,extra:Record<string,unknown>={})=>fixture.handle(request('','POST',{...input,action,...extra},key))
 const h=(id='qa-1001')=>fixture.handle(request('?kind=history&employeeId='+id))
 try{
  expect((await (await h()).json()).data.events).toEqual([])
  expect((await mark('in','qa-request-00000001',{confirmed:false})).status).toBe(400)
  expect((await mark('in','qa-request-00000001',{credential:'bad'})).status).toBe(401)
  expect((await mark('out','qa-request-00000001')).status).toBe(409)
  const entry=await mark('in','qa-request-00000001')
  expect(entry.status).toBe(201);expect(entry.headers.get('cache-control')).toBe('no-store')
  const r=(await entry.json()).data
  expect(r).toMatchObject({sequence:1,employeeId:'qa-1001',source:'terminal_code',terminalId:'qa-totem'})
  const duplicate=await mark('in','qa-request-00000001')
  expect(duplicate.status).toBe(200);expect((await duplicate.json()).data).toEqual(r)
  expect((await mark('in','qa-request-00000002')).status).toBe(409)
  expect((await mark('out','qa-request-00000001')).status).toBe(409)
  expect((await mark('break_start','qa-request-00000002')).status).toBe(201)
  expect((await mark('out','qa-request-00000003')).status).toBe(409)
  expect((await mark('break_end','qa-request-00000003')).status).toBe(201)
  expect((await mark('out','qa-request-00000004')).status).toBe(201)
  const rec=await fixture.handle(request('?kind=receipt&employeeId=qa-1001&requestKey=qa-request-00000001'))
  expect(rec.status).toBe(200);expect((await rec.json()).data).toEqual(r)
  expect((await fixture.handle(request('?kind=receipt&employeeId=qa-1002&requestKey=qa-request-00000001'))).status).toBe(404)
  const history=(await (await h()).json()).data
  expect(history.events.map((e:{action:string})=>e.action)).toEqual(['in','break_start','break_end','out'])
  expect(history.events.map((e:{sequence:number})=>e.sequence)).toEqual([1,2,3,4])
  expect((await (await h('qa-1002')).json()).data.events).toEqual([])
  expect((await h('qa-1003')).status).toBe(404)
 }finally{await fixture.close()}
},30000)
