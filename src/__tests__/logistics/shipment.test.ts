// @vitest-environment node
import {PGlite} from '@electric-sql/pglite'
import {beforeAll,afterAll,it,expect} from 'vitest'
import {readFileSync,readdirSync} from 'node:fs'
import {createInventoryCatalogHandler} from '../../lib/server/inventory-catalog'
import {createReturnHandler} from '../../lib/server/logistics-returns'
import {createDeliveryHandler} from '../../lib/server/logistics-delivery'
import {createShipmentHandler} from '../../lib/server/logistics-shipment'
import {createReservationHandler} from '../../lib/server/inventory-reservation'
import {createStockHandler} from '../../lib/server/inventory-stock'
import {createPurchaseHandler} from '../../lib/server/inventory-purchases'
import {withTenantTransaction} from '../../lib/server/tenant-transaction'
import type {ApiDependencies} from '../../lib/server/core-api'
let db:PGlite,pool:ApiDependencies['pool']
const now=()=>new Date('2026-12-23T06:00Z')
const session=(subject='warehouse-a',org='a')=>({subject,activeOrganizationId:org,expiresAt:'2026-12-23T10:00Z',revoked:false})
const call=(method:string,query:string,body?:unknown,subject='warehouse-a',org='a',site='sa')=>createInventoryCatalogHandler({sessions:{readVerifiedSession:async()=>session(subject,org)},pool,now,allowedOrigin:'https://qa.invalid'})(new Request('https://qa.invalid/catalog?siteId='+site+'&'+query,{method,headers:{origin:'https://qa.invalid','content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})}))
beforeAll(async()=>{
 db=new PGlite()
 for(const name of readdirSync('db/migrations').filter(x=>x.endsWith('.sql')).sort())await db.exec(readFileSync('db/migrations/'+name,'utf8'))
 await db.exec(`CREATE ROLE inventory_qa NOLOGIN NOSUPERUSER NOBYPASSRLS;
 GRANT USAGE ON SCHEMA operations_core TO inventory_qa;
 GRANT SELECT,UPDATE ON operations_core.organization,operations_core.site,operations_core.membership,operations_core.membership_site TO inventory_qa;
 GRANT SELECT,INSERT ON operations_core.inventory_item,operations_core.inventory_warehouse,operations_core.inventory_location,operations_core.inventory_purchase,operations_core.inventory_purchase_line,operations_core.inventory_receipt,operations_core.inventory_adjustment,operations_core.inventory_reservation,operations_core.inventory_reservation_release,operations_core.logistics_shipment,operations_core.logistics_shipment_event,operations_core.logistics_delivery_event,operations_core.logistics_return,operations_core.audit_event TO inventory_qa;
 GRANT SELECT,INSERT,UPDATE ON operations_core.inventory_purchase_guard,operations_core.inventory_position_guard TO inventory_qa;
 GRANT SELECT ON operations_core.logistics_return,operations_core.logistics_shipment,operations_core.logistics_shipment_event,operations_core.inventory_reservation,operations_core.inventory_reservation_release,operations_core.inventory_active_reservation,operations_core.inventory_kardex TO inventory_qa;
 INSERT INTO operations_core.organization(id,name) VALUES('a','A'),('b','B');
 INSERT INTO operations_core.site(organization_id,id,name) VALUES('a','sa','A'),('a','sa2','A2'),('b','sb','B');
 INSERT INTO operations_core.membership(organization_id,id,subject,role,organization_wide) VALUES('a','w','warehouse-a','warehouse',false),('a','o','ops-a','operations',true),('a','s','sales-a','sales',true),('b','w','warehouse-b','warehouse',true),('a','w2','warehouse-a2','warehouse',true);
 INSERT INTO operations_core.membership_site(organization_id,membership_id,site_id) VALUES('a','w','sa');
 GRANT SELECT,UPDATE ON operations_core.work_order TO inventory_qa;
 GRANT SELECT ON operations_core.quote_acceptance TO inventory_qa;
 INSERT INTO operations_core.crm_account(organization_id,id,site_id,name,name_key) VALUES('a','qa-account','sa','QA','qa');
 INSERT INTO operations_core.crm_opportunity(organization_id,id,site_id,account_id,owner_membership_id,title,stage,next_action,next_action_at) VALUES('a','opp','sa','qa-account','s','QA','won',NULL,NULL),('a','opp2','sa','qa-account','s','QA2','won',NULL,NULL);
 INSERT INTO operations_core.crm_quote(organization_id,id,site_id,opportunity_id,currency) VALUES('a','q','sa','opp','CLP'),('a','q2','sa','opp2','CLP');
 INSERT INTO operations_core.crm_quote_version(organization_id,quote_id,revision,valid_until,total_minor,created_by) VALUES('a','q',1,'2026-12-30T00:00Z',1000,'sales-a'),('a','q2',1,'2026-12-30T00:00Z',1000,'sales-a');
 INSERT INTO operations_core.work_order(organization_id,id,site_id,opportunity_id,account_id,quote_id,quote_revision,currency,total_minor) VALUES('a','order-one','sa','opp','qa-account','q',1,'CLP',1000),('a','order-two','sa','opp2','qa-account','q2',1,'CLP',1000);
 INSERT INTO operations_core.quote_acceptance(organization_id,order_id,accepted_by,acceptance_ref) VALUES('a','order-one','sales-a','QA'),('a','order-two','sales-a','QA2');
 SET ROLE inventory_qa;`)
 let tail=Promise.resolve()
 pool={connect:async()=>{const previous=tail;let unlock!:()=>void;tail=new Promise<void>(resolve=>{unlock=resolve});await previous
 return {query:<T>(q:string,p?:readonly unknown[])=>db.query<T>(q,p?[...p]:undefined),release:async()=>unlock()}}}
},30000)
afterAll(async()=>db?.close())
const purchase=(method:string,id:string|undefined,body?:unknown,subject='warehouse-a',org='a',site='sa')=>createPurchaseHandler({sessions:{readVerifiedSession:async()=>session(subject,org)},pool,now,allowedOrigin:'https://qa.invalid'})(new Request('https://qa.invalid/purchase?siteId='+site+(id?'&id='+id:''),{method,headers:{origin:'https://qa.invalid','content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})}))
const shipment=(method:string,body?:unknown,id?:string,subject='warehouse-a',org='a',site='sa')=>createShipmentHandler({sessions:{readVerifiedSession:async()=>session(subject,org)},pool,now,allowedOrigin:'https://qa.invalid'})(new Request('https://qa.invalid/ship?siteId='+site+(id?'&id='+id:''),{method,headers:{origin:'https://qa.invalid','content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})}))
const reserve=(method:string,body?:unknown,id?:string)=>createReservationHandler({sessions:{readVerifiedSession:async()=>session()},pool,now,allowedOrigin:'https://qa.invalid'})(new Request('https://qa.invalid/reserve?siteId=sa'+(id?'&id='+id:''),{method,headers:{origin:'https://qa.invalid','content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})}))
let reservationId:string,shipmentId:string
it('preparation from real reservation; dispatch requires explicit release and assigned actor',async()=>{
 const item=(await (await call('POST','kind=items',{sku:'QA-P',name:'Part',unit:'piece'})).json()).data.id
 const w=(await (await call('POST','kind=warehouses',{code:'W',name:'Warehouse'})).json()).data.id
 const loc=(await (await call('POST','kind=locations',{code:'L',name:'Location',warehouseId:w})).json()).data.id
 const po=(await (await purchase('POST',undefined,{purchaseRef:'QA purchase',supplierLabel:'Fictional',lines:[{itemId:item,unit:'piece',quantityMinor:'10'}]})).json()).data
 expect((await purchase('PATCH',po.id,{lineId:po.lines[0].id,locationId:loc,unit:'piece',quantityMinor:'10',receiptRef:'QA receipt',confirmed:true})).status).toBe(201)
 const r=await reserve('POST',{orderId:'order-one',itemId:item,locationId:loc,unit:'piece',quantityMinor:'7',reservationRef:'QA res',reason:'Synthetic allocation',confirmed:true});expect(r.status).toBe(201);reservationId=(await r.json()).data.reservation.id
 const draft={reservationId,assigneeMembershipId:'o',shipmentRef:'QA shipment',confirmed:true}
 expect((await shipment('POST',{...draft,reservationId:'unknown'})).status).toBe(404)
 expect((await shipment('POST',{...draft,assigneeMembershipId:'s'})).status).toBe(404)
 const prepared=await shipment('POST',draft);expect(prepared.status).toBe(201);shipmentId=(await prepared.json()).data.shipment.id
 expect((await shipment('POST',draft)).status).toBe(200)
 expect((await shipment('PATCH',{action:'dispatch',reason:'Synthetic early dispatch',confirmed:true},shipmentId,'ops-a')).status).toBe(409)
 expect((await reserve('PATCH',{reason:'Cannot release prepared',confirmed:true},reservationId)).status).toBe(409)
 expect((await delivery('POST',{outcome:'delivered',unit:'piece',quantityMinor:'1',deliveryRef:'QA premature',evidenceLabel:'Synthetic evidence',reason:'Not dispatched',confirmed:true})).status).toBe(409)
 const release=await shipment('PATCH',{action:'release',reason:'Synthetic release',confirmed:true},shipmentId);expect(release.status).toBe(200);expect((await release.json()).data.status).toBe('released')
 expect((await shipment('PATCH',{action:'dispatch',reason:'Synthetic dispatch',confirmed:true},shipmentId)).status).toBe(409)
})
it('dispatch consumes reservation once, atomically reduces on-hand, does not change unreserved balance',async()=>{
 const dispatch={action:'dispatch',reason:'Synthetic dispatch',confirmed:true}
 const r=await shipment('PATCH',dispatch,shipmentId,'ops-a');expect(r.status).toBe(200)
 const data=(await r.json()).data;expect(data.status).toBe('dispatched')
 expect(data.stock).toMatchObject({onHandMinor:'3',reservedMinor:'0',availableMinor:'3'})
 expect(data.stock.events.filter((e:{source_kind:string})=>e.source_kind==='dispatch')).toHaveLength(1)
 const retry=await shipment('PATCH',dispatch,shipmentId,'ops-a');expect((await retry.json()).data.replay).toBe(true)
 expect((await shipment('PATCH',{action:'cancel',reason:'Too late cancel',confirmed:true},shipmentId)).status).toBe(409)
 expect((await reserve('PATCH',{reason:'Cannot release dispatched',confirmed:true},reservationId)).status).toBe(409)
 expect((await shipment('GET',undefined,shipmentId,'warehouse-b','b','sb')).status).toBe(404)
 expect((await shipment('GET',undefined,shipmentId,'sales-a')).status).toBe(404)
})
const delivery=(method:string,body?:unknown,subject='ops-a',org='a',site='sa')=>createDeliveryHandler({sessions:{readVerifiedSession:async()=>session(subject,org)},pool,now,allowedOrigin:'https://qa.invalid'})(new Request('https://qa.invalid/delivery?siteId='+site+'&id='+shipmentId,{method,headers:{origin:'https://qa.invalid','content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})}))
let deliveredEventId:string,missingEventId:string
it('assigned actor confirms partial delivery, explicit evidence and bounded remainder',async()=>{
 const before=await delivery('GET');expect((await before.json()).data).toMatchObject({status:'in_transit',pendingMinor:'7',deliveredMinor:'0',missingMinor:'0'})
 const d={outcome:'delivered',unit:'piece',quantityMinor:'5',deliveryRef:'QA-D1',evidenceLabel:'Synthetic signed receipt reference',reason:'Partial handover',confirmed:true}
 expect((await delivery('POST',d,'warehouse-a')).status).toBe(404)
 const r=await delivery('POST',d);expect(r.status).toBe(201);const data=(await r.json()).data;deliveredEventId=data.event.id
 expect(data.delivery).toMatchObject({status:'partial',deliveredMinor:'5',pendingMinor:'2'})
 expect(data.event.evidenceDigest).toMatch(/^[a-f0-9]{64}$/)
 expect((await delivery('POST',d)).status).toBe(200)
 expect((await delivery('POST',{...d,quantityMinor:'4'})).status).toBe(409)
 expect((await delivery('POST',{...d,deliveryRef:'QA-D2',quantityMinor:'3'})).status).toBe(409)
})
it('shortage must be explicit; completed with shortage does not silently replenish stock',async()=>{
 const shortage={outcome:'missing',unit:'piece',quantityMinor:'2',deliveryRef:'QA-shortage',evidenceLabel:'Synthetic shortage report',reason:'Two unavailable at handover',confirmed:true}
 const r=await delivery('POST',shortage);expect(r.status).toBe(201);const data=(await r.json()).data;missingEventId=data.event.id
 expect(data.delivery).toMatchObject({status:'completed_with_shortage',deliveredMinor:'5',missingMinor:'2',pendingMinor:'0'})
 expect((await delivery('POST',{...shortage,deliveryRef:'QA-another'})).status).toBe(409)
 expect((await delivery('GET',undefined,'warehouse-b','b','sb')).status).toBe(404)
 expect((await shipment('PATCH',{action:'dispatch',reason:'Synthetic dispatch',confirmed:true},shipmentId,'ops-a').then(r=>r.json())).data.stock.onHandMinor).toBe('3')
 await expect(withTenantTransaction(pool,session(),sql=>sql.query('DELETE FROM operations_core.logistics_delivery_event WHERE id=$1',[deliveredEventId]),now)).rejects.toThrow()
})
const returned=(method:string,body?:unknown,subject='warehouse-a',org='a',site='sa',order?:string)=>createReturnHandler({sessions:{readVerifiedSession:async()=>session(subject,org)},pool,now,allowedOrigin:'https://qa.invalid'})(new Request('https://qa.invalid/returns?siteId='+site+(order?'&orderId='+order:'&id='+shipmentId),{method,headers:{origin:'https://qa.invalid','content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})}))
it('warehouse physical confirmation replenishes exact return once; missing remains missing until recovered',async()=>{
 const before=(await (await returned('GET')).json()).data.shipments[0]
 expect(before).toMatchObject({dispatchedMinor:'7',deliveredRetainedMinor:'5',unresolvedMissingMinor:'2',returnedMinor:'0',netStockOutMinor:'7'})
 const request={deliveryEventId:missingEventId,unit:'piece',quantityMinor:'2',returnRef:'QA found',reason:'Synthetic recovered items',evidenceLabel:'Synthetic warehouse receipt',confirmed:true,restockable:true}
 expect((await returned('POST',{...request,restockable:false})).status).toBe(400)
 expect((await returned('POST',request,'ops-a')).status).toBe(404)
 const r=await returned('POST',request);expect(r.status).toBe(201);const d=(await r.json()).data
 expect(d.stock).toMatchObject({onHandMinor:'5',availableMinor:'5',reservedMinor:'0'})
 expect(d.reconciliation).toMatchObject({dispatchedMinor:'7',unresolvedMissingMinor:'0',returnedMinor:'2',deliveredRetainedMinor:'5',netStockOutMinor:'5'})
 expect((await returned('POST',request)).status).toBe(200)
 expect((await returned('POST',{...request,returnRef:'QA duplicate recovery'})).status).toBe(409)
 expect((await returned('POST',{...request,deliveryEventId:'unknown',returnRef:'QA unknown'})).status).toBe(404)
})
it('delivered goods may return partially, order/shipment reconciliation preserves gross evidence',async()=>{
 const input={deliveryEventId:deliveredEventId,unit:'piece',quantityMinor:'1',returnRef:'QA customer return',reason:'Synthetic verified return',evidenceLabel:'Synthetic warehouse receipt 2',confirmed:true,restockable:true}
 const r=await returned('POST',input);expect(r.status).toBe(201);const d=(await r.json()).data
 expect(d.stock.onHandMinor).toBe('6')
 expect(d.reconciliation).toMatchObject({deliveredGrossMinor:'5',missingGrossMinor:'2',deliveredRetainedMinor:'4',unresolvedMissingMinor:'0',returnedMinor:'3',netStockOutMinor:'4',pendingMinor:'0'})
 expect((await returned('POST',{...input,returnRef:'QA overreturn',quantityMinor:'5'})).status).toBe(409)
 const order=await returned('GET',undefined,'ops-a','a','sa','order-one');expect((await order.json()).data.shipments).toEqual([d.reconciliation])
 expect((await returned('GET',undefined,'warehouse-b','b','sb','order-one')).status).toBe(404)
 expect(d.stock.events.filter((e:{source_kind:string})=>e.source_kind==='return')).toHaveLength(2)
 await expect(withTenantTransaction(pool,session(),sql=>sql.query('DELETE FROM operations_core.logistics_return WHERE id=$1',[d.returned.id]),now)).rejects.toThrow()
})
