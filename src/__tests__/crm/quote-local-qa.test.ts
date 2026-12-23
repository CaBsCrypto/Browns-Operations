// @vitest-environment node
import {it,expect} from 'vitest'
import {createLocalCrmFixture,allowLocalCrmQA} from '../../lib/server/crm-local-qa'
import {GET,POST,PATCH} from '../../app/api/crm/qa/route'
const future='2027-12-01T10:00:00Z'
function req(query='siteId=sa',method='GET',body?:unknown,headers:Record<string,string>={}){
 return new Request('http://localhost:4490/api/crm/qa?'+query,{method,headers:{host:'127.0.0.1:4490','x-forwarded-host':'127.0.0.1:4490','x-forwarded-for':'127.0.0.1',...(method==='GET'?{}:{origin:'http://127.0.0.1:4490','content-type':'application/json'}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})})
}
it('quote and order resources keep the local route fail-closed',async()=>{
 const path='siteId=sa&resource=quote'
 expect(allowLocalCrmQA(req(path,'POST',{}),'production','1')).toBe(false)
 expect(allowLocalCrmQA(req(path,'POST',{},{origin:'https://external.invalid'}),'development','1')).toBe(false)
 expect((await GET(req(path))).status).toBe(503)
 expect((await POST(req(path,'POST',{}))).status).toBe(503)
 expect((await PATCH(req(path,'PATCH',{}))).status).toBe(503)
})
it('same SQL fixture goes lead to proposal, quote revisions, explicit acceptance, one order and won',async()=>{
 const fixture=await createLocalCrmFixture()
 const invoke=async(query:string,method='GET',body?:unknown,expected=200)=>{const r=await fixture.handle(req(query,method,body));expect(r.status).toBe(expected);return (await r.json()).data}
 try{
  const common={ownerMembershipId:'seller',title:'Fictional quote opportunity',nextAction:'QA quote',nextActionAt:future}
  const lead=await invoke('siteId=sa','POST',{accountId:'account',contactId:null,...common},201)
  const q='siteId=sa&resource=quote',input={opportunityId:lead.id,currency:'CLP',validUntil:future,lines:[{description:'QA service',quantity:2,unitMinor:'1000'}]}
  await invoke(q,'POST',input,409)
  const pipeline='siteId=sa&id='+lead.id
  await invoke(pipeline,'PATCH',{...common,expectedRevision:1,stage:'qualified',reason:'QA qualify'})
  await invoke(pipeline,'PATCH',{...common,expectedRevision:2,stage:'proposal',reason:'QA propose'})
  const original=await invoke(q,'POST',input,201)
  expect(original).toMatchObject({revision:1,totalMinor:'2000'})
  const details=q+'&id='+original.id
  const next={expectedRevision:1,validUntil:future,lines:[{description:'QA service adjusted',quantity:3,unitMinor:'1500'}]}
  const revised=await invoke(details,'PATCH',next)
  expect(revised).toMatchObject({revision:2,totalMinor:'4500'})
  await invoke(details,'PATCH',next,409)
  const historical=await invoke(details+'&revision=1')
  expect(historical.quote.totalMinor).toBe('2000');expect(historical.versions.map((v:{revision:number})=>v.revision)).toEqual([2,1])
  const list=await invoke(q+'&opportunityId='+lead.id)
  expect(list.quotes).toMatchObject([{id:original.id,revision:2,total_minor:'4500'}])
  const accept='siteId=sa&resource=acceptance',acceptance={quoteId:original.id,revision:2,acceptanceRef:'qa-ref-1',confirmed:true}
  await invoke(accept,'POST',{...acceptance,confirmed:false},400)
  await invoke(accept,'POST',{...acceptance,revision:1},409)
  const order=await invoke(accept,'POST',acceptance,201)
  expect(order).toMatchObject({opportunityId:lead.id,quoteRevision:2,totalMinor:'4500',status:'confirmed'})
  expect(await invoke(accept,'POST',acceptance)).toEqual(order)
  await invoke(accept,'POST',{...acceptance,acceptanceRef:'qa-ref-2'},409)
  const saved=await invoke('siteId=sa&resource=orders')
  expect(saved.orders).toEqual([expect.objectContaining({id:order.id,opportunityId:lead.id,status:'confirmed'})])
  const detail=await invoke('siteId=sa&resource=orders&id='+order.id)
  expect(detail.order.id).toBe(order.id);expect(detail.history[0].status).toBe('confirmed')
  expect((await invoke(pipeline)).opportunity).toMatchObject({stage:'won',revision:4})
  await invoke('siteId=sb&resource=quote&id='+original.id,'GET',undefined,404)
  await invoke('siteId=sb&resource=orders&id='+order.id,'GET',undefined,404)
  await invoke('siteId=sa&resource=orders&id='+order.id,'POST',{},405)
  await invoke('siteId=sa&resource=quote&resource=orders','GET',undefined,400)
 }finally{await fixture.close()}
},30000)
