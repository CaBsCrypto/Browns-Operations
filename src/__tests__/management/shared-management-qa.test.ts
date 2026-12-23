// @vitest-environment node
import {it,expect} from 'vitest'
import {createLocalCrmFixture} from '../../lib/server/crm-local-qa'
import {GET,POST,PATCH} from '../../app/api/crm/qa/route'
const req=(resource:string,q='',m='GET',b?:unknown)=>new Request('http://localhost:4499/api/crm/qa?siteId=sa&resource='+resource+q,{method:m,headers:{host:'127.0.0.1:4499','content-type':'application/json',...(m==='GET'?{}:{origin:'http://127.0.0.1:4499'})},...(b===undefined?{}:{body:JSON.stringify(b)})})
it('shared read-only manager resources remain closed by default',async()=>{
 for(const resource of ['management','alerts','approvalQueue']){
  expect((await GET(req(resource))).status).toBe(503);expect((await POST(req(resource,'','POST',{}))).status).toBe(503);expect((await PATCH(req(resource,'','PATCH',{}))).status).toBe(503)
 }
})
it('CRM, inventory and finance mutations update actual shared KPIs, alerts and decision queue',async()=>{
 const fixture=await createLocalCrmFixture()
 const call=async(resource:string,q='',m='GET',b?:unknown,status=200)=>{const r=await fixture.handle(req(resource,q,m,b));expect(r.status).toBe(status);return (await r.json()).data}
 try{
  const date=new Date().toISOString().slice(0,10),future=new Date(Date.now()+86400000).toISOString(),range='&from='+date+'&to='+date
  const base=await call('management',range)
  expect(base.operational).toMatchObject({active_people:2,attendance_in:0,opportunities_open:0,orders_open:0,positions_on_hand:0})
  expect(base.finance).toEqual([])
  for(const resource of ['management','alerts','approvalQueue'])await call(resource,'','POST',{},405)
  const lead=await call('pipeline','','POST',{accountId:'account',contactId:null,ownerMembershipId:'seller',title:'Fictional shared order',nextAction:'QA discover',nextActionAt:future},201)
  expect((await call('management',range)).operational.opportunities_open).toBe(1)
  for(const [revision,stage] of [[1,'qualified'],[2,'proposal']])await call('pipeline','&id='+lead.id,'PATCH',{ownerMembershipId:'seller',title:'Fictional shared order',nextAction:'QA discover',nextActionAt:future,expectedRevision:revision,stage,reason:'QA stage'})
  const quote=await call('quote','','POST',{opportunityId:lead.id,currency:'CLP',validUntil:future,lines:[{description:'Fictional product',quantity:6,unitMinor:'100'}]},201)
  const order=await call('acceptance','','POST',{quoteId:quote.id,revision:1,acceptanceRef:'QA-shared-accepted',confirmed:true},201)
  const purchase=await call('purchase','','POST',{purchaseRef:'qa-shared-po',supplierLabel:'Synthetic supplier',lines:[{itemId:'qa-item',unit:'piece',quantityMinor:'6'}]},201)
  await call('purchase','&id='+purchase.id,'PATCH',{lineId:purchase.lines[0].id,locationId:'qa-location',unit:'piece',quantityMinor:'6',receiptRef:'qa-shared-receipt',confirmed:true},201)
  await call('reservation','','POST',{orderId:order.id,itemId:'qa-item',locationId:'qa-location',unit:'piece',quantityMinor:'6',reservationRef:'qa-shared-res',reason:'QA reservation',confirmed:true},201)
  await call('receivables','','POST',{orderId:order.id,documentRef:'QA AR shared',issuedOn:date,dueOn:date},201)
  const ap=await call('payables','','POST',{documentRef:'QA AP shared',category:'services',counterpartyLabel:'Fictional vendor',currency:'CLP',totalMinor:'200',issuedOn:date,dueOn:date},201)
  const shared=await call('management',range)
  expect(shared.operational).toMatchObject({opportunities_open:0,opportunities_won:1,orders_open:1,positions_on_hand:1,positions_reserved:1,attendance_in:0})
  expect(shared.finance).toMatchObject([{currency:'CLP',receivableDueMinor:'600',pendingPayableMinor:'200',payableDueMinor:'0'}])
  expect((await call('alerts')).current).toMatchObject({pending_payables:1,fully_reserved_positions:1})
  const queue=await call('approvalQueue')
  expect(queue.pending).toMatchObject([{kind:'payable',resource_id:ap.id}]);expect(queue.history).toEqual([])
  await call('approval','&id='+ap.id,'PATCH',{decision:'approved',reason:'QA manager decision'})
  expect((await call('approvalQueue')).pending).toEqual([])
  expect((await call('approvalQueue')).history).toMatchObject([{kind:'payable',resource_id:ap.id,decision:'approved'}])
  expect((await call('alerts')).current.pending_payables).toBe(0)
  expect((await call('management',range)).finance).toMatchObject([{currency:'CLP',pendingPayableMinor:'0',payableDueMinor:'200'}])
  const denied=await fixture.handle(new Request('http://localhost:4499/api/crm/qa?siteId=sb&resource=management'+range));expect(denied.status).toBe(404)
 }finally{await fixture.close()}
},30000)
