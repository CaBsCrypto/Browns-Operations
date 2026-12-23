// @vitest-environment node
import {it,expect} from 'vitest'
import {allowLocalCrmQA,createLocalCrmFixture} from '../../lib/server/crm-local-qa'
import {GET,POST,PATCH} from '../../app/api/crm/qa/route'
const input={accountId:'account',contactId:null,ownerMembershipId:'seller',title:'Fictional opportunity',nextAction:'QA discovery',nextActionAt:'2027-01-01T12:00:00Z'}
function req(query='siteId=sa',method='GET',body?:unknown,headers:Record<string,string>={}){
 return new Request('http://localhost:4486/api/crm/qa?'+query,{method,headers:{host:'127.0.0.1:4486','x-forwarded-host':'127.0.0.1:4486','x-forwarded-for':'127.0.0.1',...(method==='GET'?{}:{origin:'http://127.0.0.1:4486','content-type':'application/json'}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})})
}
it('requires opt-in local dev and exact loopback mutation Origin',async()=>{
 expect(allowLocalCrmQA(req(),'development','1')).toBe(true)
 expect(allowLocalCrmQA(req('siteId=sa','POST',input),'development','1')).toBe(true)
 expect(allowLocalCrmQA(req('siteId=sa','POST',input,{origin:'https://example.invalid'}),'development','1')).toBe(false)
 expect(allowLocalCrmQA(req('siteId=sa','POST',input,{'sec-fetch-site':'cross-site'}),'development','1')).toBe(false)
 expect(allowLocalCrmQA(req('siteId=sa','POST',input,{'x-forwarded-for':'203.0.113.1'}),'development','1')).toBe(false)
 expect(allowLocalCrmQA(req(),'production','1')).toBe(false)
 expect(allowLocalCrmQA(req(),'development','0')).toBe(false)
 expect((await GET(req())).status).toBe(503)
 expect((await POST(req('siteId=sa','POST',input))).status).toBe(503)
 expect((await PATCH(req('siteId=sa&id=x','PATCH',{}))).status).toBe(503)
})
it('creates and moves a lead with database reread, history, revision guard and scoped denials',async()=>{
 const fixture=await createLocalCrmFixture()
 try{
  const created=await fixture.handle(req('siteId=sa','POST',input))
  expect(created.status).toBe(201);expect(created.headers.get('cache-control')).toBe('no-store')
  const lead=(await created.json()).data
  expect(lead).toMatchObject({title:input.title,stage:'lead',revision:1})
  expect((await (await fixture.handle(req())).json()).data.columns[0].opportunities).toEqual([lead])
  const update={ownerMembershipId:'seller',expectedRevision:1,title:input.title,stage:'qualified',nextAction:input.nextAction,nextActionAt:input.nextActionAt,reason:'QA move'}
  const query='siteId=sa&id='+lead.id
  expect((await fixture.handle(req(query,'PATCH',{...update,stage:'won'}))).status).toBe(400)
  expect((await fixture.handle(req(query,'PATCH',{...update,ownerMembershipId:'other-seller'}))).status).toBe(404)
  expect((await fixture.handle(req('siteId=sb','POST',{...input,accountId:'other-account'}))).status).toBe(404)
  const moved=await fixture.handle(req(query,'PATCH',update))
  expect(moved.status).toBe(200)
  expect((await moved.json()).data).toMatchObject({stage:'qualified',revision:2})
  expect((await fixture.handle(req(query,'PATCH',update))).status).toBe(409)
  expect((await fixture.handle(req('siteId=sa','POST',{...input,title:''}))).status).toBe(400)
  expect((await fixture.handle(req('siteId=sb'))).status).toBe(404)
  const detail=(await (await fixture.handle(req(query))).json()).data
  expect(detail.opportunity).toMatchObject({stage:'qualified',revision:2})
  expect(detail.history).toMatchObject([{revision:2,stage:'qualified'},{revision:1,stage:'lead'}])
 }finally{await fixture.close()}
},30000)
