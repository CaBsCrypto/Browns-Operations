// @vitest-environment node
import {it,expect} from 'vitest'
import {createLocalCrmFixture,allowLocalCrmQA} from '../../lib/server/crm-local-qa'
import {GET,POST,PATCH} from '../../app/api/crm/qa/route'
const req=(resource:string,query='',method='GET',body?:unknown,key='qa-payment-reference-0001',origin='http://127.0.0.1:4493')=>new Request('http://127.0.0.1:4493/api/crm/qa?siteId=sa&resource='+resource+query,{method,headers:{host:'127.0.0.1:4493','x-forwarded-host':'127.0.0.1:4493','x-forwarded-for':'127.0.0.1',...(method==='GET'?{}:{origin,'content-type':'application/json','idempotency-key':key})},...(body===undefined?{}:{body:JSON.stringify(body)})})
it('finance remains unavailable by default and in production/foreign origins',async()=>{
 for(const resource of ['receivables','payables','approval','payments','cash','financeReport']){
  expect(allowLocalCrmQA(req(resource),'production','1')).toBe(false)
  expect(allowLocalCrmQA(req(resource,'','POST',{},undefined,'https://evil.invalid'),'development','1')).toBe(false)
  expect((await GET(req(resource))).status).toBe(503)
  expect((await POST(req(resource,'','POST',{}))).status).toBe(503)
  expect((await PATCH(req(resource,'','PATCH',{}))).status).toBe(503)
 }
})
it('shared CRM order → real SQL obligations → separate approval → bounded settlement → independent cash and match',async()=>{
 const fixture=await createLocalCrmFixture()
 const call=async(r:string,q='',m='GET',b?:unknown,status=200,key?:string)=>{const res=await fixture.handle(req(r,q,m,b,key));expect(res.status).toBe(status);return (await res.json()).data}
 try{
  const future=new Date(Date.now()+86400000).toISOString(),date=new Date().toISOString().slice(0,10),range='&from='+date+'&to='+date
  const base={ownerMembershipId:'seller',title:'Fictional finance order',nextAction:'QA followup',nextActionAt:future}
  const lead=await call('pipeline','','POST',{accountId:'account',contactId:null,...base},201)
  for(const [revision,stage] of [[1,'qualified'],[2,'proposal']])await call('pipeline','&id='+lead.id,'PATCH',{...base,expectedRevision:revision,stage,reason:'QA proposal'})
  const quote=await call('quote','','POST',{opportunityId:lead.id,currency:'CLP',validUntil:future,lines:[{description:'QA order',quantity:3,unitMinor:'1500'}]},201)
  const order=await call('acceptance','','POST',{quoteId:quote.id,revision:1,acceptanceRef:'qa-acceptance',confirmed:true},201)
  const arBody={orderId:order.id,documentRef:'QA receivable',issuedOn:date,dueOn:date}
  const ar=await call('receivables','','POST',arBody,201)
  expect(ar.totalMinor).toBe('4500')
  await call('receivables','','POST',arBody,409)
  const pay={kind:'payment',currency:'CLP',amountMinor:'1200',externalRef:'QA partial',occurredOn:date,reason:'QA synthetic settlement',confirmed:true},arId='&id='+ar.id
  await call('payments',arId,'POST',{...pay,amountMinor:'4600'},409)
  await call('payments',arId,'POST',{...pay,confirmed:false},400)
  const paid=await call('payments',arId,'POST',pay,201)
  expect(paid.balance.balanceMinor).toBe('3300')
  expect((await call('payments',arId,'POST',pay)).replay).toBe(true)
  await call('payments',arId,'POST',{...pay,amountMinor:'1000'},409)
  const ap=await call('payables','','POST',{documentRef:'QA AP',category:'services',counterpartyLabel:'Fictional vendor',currency:'USD',totalMinor:'1000',issuedOn:date,dueOn:date},201)
  const apId='&id='+ap.id,decision={decision:'approved',reason:'QA manager approval'}
  await call('payables',apId,'PATCH',decision,404)
  await call('payments',apId,'POST',{...pay,currency:'USD',amountMinor:'250',externalRef:'QA outgoing'},409,'qa-payment-reference-0002')
  const approved=await call('approval',apId,'PATCH',decision)
  expect(approved.approval).toBe('approved')
  await call('approval',apId,'GET',undefined,405)
  await call('payments',apId,'POST',{...pay,currency:'USD',amountMinor:'250',externalRef:'QA outgoing'},201,'qa-payment-reference-0002')
  const before=await call('financeReport',range)
  expect(before.totals[0]).toMatchObject({currency:'CLP',receivable_due_minor:'3300',unmatched_event_minor:'1200',cash_net_minor:'0'})
  const c=await call('cash','','POST',{direction:'in',currency:'CLP',amountMinor:'1200',statementRef:'QA independent statement',occurredOn:date,evidenceLabel:'QA synthetic statement',confirmed:true},201)
  await call('cash','&id='+c.id,'PATCH',{eventId:paid.event.id,reason:'QA match',confirmed:true},201)
  const final=await call('financeReport',range)
  expect(final.totals).toMatchObject([{currency:'CLP',receivable_due_minor:'3300',cash_net_minor:'1200',unmatched_event_minor:'0',unmatched_cash_minor:'0'},{currency:'USD',payable_due_minor:'750',cash_net_minor:'0',unmatched_event_minor:'250'}])
  expect((await call('payments',arId)).events).toHaveLength(1)
 }finally{await fixture.close()}
},30000)
