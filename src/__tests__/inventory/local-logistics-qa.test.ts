// @vitest-environment node
import {it,expect} from 'vitest'
import {createLocalCrmFixture,allowLocalCrmQA} from '../../lib/server/crm-local-qa'
import {GET,POST,PATCH} from '../../app/api/crm/qa/route'
const future=()=>new Date(Date.now()+86400000).toISOString()
const req=(query='siteId=sa',method='GET',body?:unknown,headers:Record<string,string>={})=>new Request('http://localhost:4492/api/crm/qa?'+query,{method,headers:{host:'127.0.0.1:4492','x-forwarded-host':'127.0.0.1:4492','x-forwarded-for':'127.0.0.1',...(method==='GET'?{}:{origin:'http://127.0.0.1:4492','content-type':'application/json'}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})})
it('shared local route denies production, wrong origin and remote requests',async()=>{
 const route='siteId=sa&resource=purchase'
 expect(allowLocalCrmQA(req(route,'POST',{}),'production','1')).toBe(false)
 expect(allowLocalCrmQA(req(route,'POST',{},{origin:'https://evil.invalid'}),'development','1')).toBe(false)
 expect(allowLocalCrmQA(req(route,'POST',{}, {'x-forwarded-for':'203.0.113.1'}),'development','1')).toBe(false)
 expect((await GET(req(route))).status).toBe(503)
 expect((await POST(req(route,'POST',{}))).status).toBe(503)
 expect((await PATCH(req(route,'PATCH',{}))).status).toBe(503)
})
it('same-tenant CRM order → purchase receipt/reservation → release/dispatch → delivery + shortage → return and reconcile',async()=>{
 const fixture=await createLocalCrmFixture()
 const call=async(resource:string,query='',method='GET',body?:unknown,expected=200,site='sa')=>{const res=await fixture.handle(req('siteId='+site+'&resource='+resource+query,method,body));expect(res.status).toBe(expected);return (await res.json()).data}
 try{
  const date=future(),base={ownerMembershipId:'seller',title:'Fictional logistics order',nextAction:'QA followup',nextActionAt:date}
  const lead=await call('pipeline','','POST',{accountId:'account',contactId:null,...base},201)
  const path='&id='+lead.id
  await call('pipeline',path,'PATCH',{...base,expectedRevision:1,stage:'qualified',reason:'QA qualify'})
  await call('pipeline',path,'PATCH',{...base,expectedRevision:2,stage:'proposal',reason:'QA proposal'})
  const quote=await call('quote','','POST',{opportunityId:lead.id,currency:'CLP',validUntil:date,lines:[{description:'QA product',quantity:6,unitMinor:'100'}]},201)
  const order=await call('acceptance','','POST',{quoteId:quote.id,revision:1,acceptanceRef:'qa-accepted',confirmed:true},201)
  expect((await call('orders')).orders[0].id).toBe(order.id)
  expect((await call('catalog','&kind=items')).records[0]).toMatchObject({id:'qa-item',unit:'piece'})
  const pos='&id=qa-item&locationId=qa-location'
  expect(await call('stock',pos)).toMatchObject({onHandMinor:'0',reservedMinor:'0',availableMinor:'0'})
  const purchase=await call('purchase','','POST',{purchaseRef:'qa-po',supplierLabel:'Fictional supplier',lines:[{itemId:'qa-item',unit:'piece',quantityMinor:'10'}]},201)
  const po='&id='+purchase.id,receipt={lineId:purchase.lines[0].id,locationId:'qa-location',unit:'piece',quantityMinor:'10',receiptRef:'qa-receipt',confirmed:true}
  await call('purchase',po,'PATCH',{...receipt,quantityMinor:'11'},409)
  await call('purchase',po,'PATCH',{...receipt,confirmed:false},400)
  const rec=await call('purchase',po,'PATCH',receipt,201)
  expect(rec.purchase.status).toBe('received')
  expect((await call('purchase',po,'PATCH',receipt)).receipt).toEqual(rec.receipt)
  const reserve={orderId:order.id,itemId:'qa-item',locationId:'qa-location',unit:'piece',quantityMinor:'6',reservationRef:'qa-res',reason:'QA reservation',confirmed:true}
  await call('reservation','','POST',{...reserve,quantityMinor:'11'},409)
  const r=await call('reservation','','POST',reserve,201)
  expect(r.stock).toMatchObject({onHandMinor:'10',reservedMinor:'6',availableMinor:'4'})
  const prepared=await call('shipment','','POST',{reservationId:r.reservation.id,assigneeMembershipId:'operator',shipmentRef:'qa-ship',confirmed:true},201)
  const ship='&id='+prepared.shipment.id,dispatch={action:'dispatch',reason:'QA dispatch',confirmed:true}
  await call('dispatch',ship,'PATCH',dispatch,409)
  await call('shipment',ship,'PATCH',{action:'release',reason:'QA warehouse release',confirmed:true})
  await call('shipment',ship,'PATCH',dispatch,409) // warehouse isn't assigned operator
  const dispatched=await call('dispatch',ship,'PATCH',dispatch)
  expect(dispatched.stock).toMatchObject({onHandMinor:'4',reservedMinor:'0',availableMinor:'4'})
  expect((await call('dispatch',ship,'PATCH',dispatch)).replay).toBe(true)
  const proof={outcome:'delivered',unit:'piece',quantityMinor:'4',deliveryRef:'qa-del',evidenceLabel:'QA evidence',reason:'QA delivery',confirmed:true}
  const delivered=await call('delivery',ship,'POST',proof,201)
  const missing=await call('delivery',ship,'POST',{...proof,outcome:'missing',quantityMinor:'2',deliveryRef:'qa-missing'},201)
  expect(missing.delivery).toMatchObject({deliveredMinor:'4',missingMinor:'2',pendingMinor:'0'})
  const returned=await call('returns',ship,'POST',{deliveryEventId:missing.event.id,unit:'piece',quantityMinor:'1',returnRef:'qa-return',reason:'QA restock',evidenceLabel:'QA evidence',confirmed:true,restockable:true},201)
  expect(returned.stock).toMatchObject({onHandMinor:'5',reservedMinor:'0',availableMinor:'5'})
  expect((await call('returns',ship)).shipments[0]).toMatchObject({returnedMinor:'1',netStockOutMinor:'5',unresolvedMissingMinor:'1'})
  const history=await call('stock',pos)
  expect(history.events.map((e:{source_kind:string})=>e.source_kind).sort()).toEqual(['dispatch','receipt','return'])
  expect((await call('delivery',ship)).events.map((e:{id:string})=>e.id)).toContain(delivered.event.id)
  await call('stock',pos,'GET',undefined,404,'sb')
  await call('shipment',ship,'GET',undefined,404,'sb')
  await call('dispatch',ship,'GET',undefined,405)
 }finally{await fixture.close()}
},30000)
