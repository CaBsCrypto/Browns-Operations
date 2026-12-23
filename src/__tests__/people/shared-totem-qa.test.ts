// @vitest-environment node
import {it,expect} from 'vitest'
import {createLocalCrmFixture,allowLocalCrmQA} from '../../lib/server/crm-local-qa'
import {GET,POST,PATCH} from '../../app/api/crm/qa/route'
const input={method:'code',credential:'QA-1001',selectedEmployeeId:'qa-1001',action:'in',confirmed:true,claimedDeviceAt:null}
const req=(resource='totem',query='',method='GET',body?:unknown,key='qa-shared-request-0001',headers:Record<string,string>={},site='sa')=>new Request('http://localhost:4503/api/crm/qa?siteId='+site+'&resource='+resource+query,{method,headers:{host:'127.0.0.1:4503','x-forwarded-for':'127.0.0.1','x-forwarded-host':'127.0.0.1:4503',...(method==='GET'?{}:{origin:'http://127.0.0.1:4503','content-type':'application/json','idempotency-key':key}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})})
it('shared totem denies production, hostile origin, forwarding and disabled default',async()=>{
 expect(allowLocalCrmQA(req('totem','','POST',input),'production','1')).toBe(false)
 expect(allowLocalCrmQA(req('totem','','POST',input,undefined,{origin:'https://evil.invalid'}),'development','1')).toBe(false)
 expect(allowLocalCrmQA(req('totem','','GET',undefined,undefined,{'x-forwarded-for':'203.0.113.9'}),'development','1')).toBe(false)
 expect((await GET(req())).status).toBe(503)
 expect((await POST(req('totem','','POST',input))).status).toBe(503)
 expect((await PATCH(req('totem','','PATCH',input))).status).toBe(503)
})
it('shared attendance transitions feed actual management counts and recover original receipt without duplicates',async()=>{
 const f=await createLocalCrmFixture(),date=new Date().toISOString().slice(0,10),range='&from='+date+'&to='+date
 const call=async(r:string,q='',m='GET',b?:unknown,status=200,key?:string,site='sa')=>{const response=await f.handle(req(r,q,m,b,key,{},site));expect(response.status).toBe(status);return (await response.json()).data}
 const mark=(action:string,key:string,status=201,extra:Record<string,unknown>={})=>call('totem','','POST',{...input,action,...extra},status,key)
 try{
  let kpi=(await call('management',range)).operational
  expect(kpi).toMatchObject({active_people:2,attendance_in:0,attendance_out:0,break_start:0,break_end:0})
  expect((await call('totem','&kind=history&employeeId=qa-1001')).events).toEqual([])
  await mark('in','qa-shared-request-0001',400,{confirmed:false})
  await mark('in','qa-shared-request-0001',401,{credential:'bad'})
  await mark('out','qa-shared-request-0001',409)
  const receipt=await mark('in','qa-shared-request-0001')
  expect(receipt).toMatchObject({employeeId:'qa-1001',sequence:1,source:'terminal_code'})
  expect(await mark('in','qa-shared-request-0001',200)).toEqual(receipt)
  await mark('in','qa-shared-request-0002',409)
  await mark('out','qa-shared-request-0001',409)
  expect((await call('management',range)).operational.attendance_in).toBe(1)
  await mark('break_start','qa-shared-request-0002')
  await mark('out','qa-shared-request-0003',409)
  await mark('break_end','qa-shared-request-0003')
  await mark('out','qa-shared-request-0004')
  const rec='&kind=receipt&employeeId=qa-1001&requestKey=qa-shared-request-0001'
  expect(await call('totem',rec)).toEqual(receipt)
  await call('totem',rec.replace('qa-1001','qa-1002'),'GET',undefined,404)
  await call('totem','&kind=history&employeeId=qa-1003','GET',undefined,404)
  await call('totem','&kind=history&employeeId=qa-1001','GET',undefined,404,undefined,'sb')
  await call('totem','&siteId=sa','GET',undefined,400)
  await call('totem','','PATCH',input,405)
  const history=await call('totem','&kind=history&employeeId=qa-1001')
  expect(history.events.map((e:{action:string})=>e.action)).toEqual(['in','break_start','break_end','out'])
  expect(history.events.map((e:{sequence:number})=>e.sequence)).toEqual([1,2,3,4])
  expect((await call('totem','&kind=history&employeeId=qa-1002')).events).toEqual([])
  kpi=(await call('management',range)).operational
  expect(kpi).toMatchObject({active_people:2,attendance_in:1,attendance_out:1,break_start:1,break_end:1})
  expect(JSON.stringify(kpi)).not.toContain('qa-1001')
 }finally{await f.close()}
},30000)
