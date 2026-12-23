// @vitest-environment node
import {PGlite} from '@electric-sql/pglite'
import {beforeAll,afterAll,it,expect} from 'vitest'
import {readFileSync,readdirSync} from 'node:fs'
import {createInventoryCatalogHandler} from '../../lib/server/inventory-catalog'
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
 GRANT SELECT,INSERT ON operations_core.inventory_item,operations_core.inventory_warehouse,operations_core.inventory_location,operations_core.inventory_purchase,operations_core.inventory_purchase_line,operations_core.inventory_receipt,operations_core.inventory_adjustment,operations_core.inventory_reservation,operations_core.inventory_reservation_release,operations_core.audit_event TO inventory_qa;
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
let item:string,loc:string,reservationId:string
const stock=(method:string,body?:unknown)=>createStockHandler({sessions:{readVerifiedSession:async()=>session()},pool,now,allowedOrigin:'https://qa.invalid'})(new Request('https://qa.invalid/stock?siteId=sa&id='+item+'&locationId='+loc,{method,headers:{origin:'https://qa.invalid','content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})}))
const reserve=(method:string,body?:unknown,id?:string,subject='warehouse-a',org='a',site='sa')=>createReservationHandler({sessions:{readVerifiedSession:async()=>session(subject,org)},pool,now,allowedOrigin:'https://qa.invalid'})(new Request('https://qa.invalid/reserve?siteId='+site+(id?'&id='+id:''),{method,headers:{origin:'https://qa.invalid','content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})}))
let payload:Record<string,unknown>
it('competing submitted reservations cannot both consume the last available stock in serialized embedded QA',async()=>{
 item=(await (await call('POST','kind=items',{sku:'QA-P',name:'Part',unit:'piece'})).json()).data.id
 const w=(await (await call('POST','kind=warehouses',{code:'W',name:'Warehouse'})).json()).data.id
 loc=(await (await call('POST','kind=locations',{code:'L',name:'Location',warehouseId:w})).json()).data.id
 const po=(await (await purchase('POST',undefined,{purchaseRef:'QA purchase',supplierLabel:'Fictional',lines:[{itemId:item,unit:'piece',quantityMinor:'10'}]})).json()).data
 expect((await purchase('PATCH',po.id,{lineId:po.lines[0].id,locationId:loc,unit:'piece',quantityMinor:'10',receiptRef:'QA receipt',confirmed:true})).status).toBe(201)
 const common={orderId:'order-one',itemId:item,locationId:loc,unit:'piece',quantityMinor:'7',reservationRef:'QA res 1',reason:'Synthetic allocation',confirmed:true}
 const second={...common,orderId:'order-two',reservationRef:'QA res 2'}
 const candidates=await Promise.all([reserve('POST',common),reserve('POST',second)])
 expect(candidates.map(r=>r.status).sort()).toEqual([201,409])
 const idx=candidates.findIndex(r=>r.status===201);payload=idx===0?common:second
 const d=(await candidates[idx].json()).data;reservationId=d.reservation.id
 expect(d.stock).toMatchObject({onHandMinor:'10',reservedMinor:'7',availableMinor:'3'})
 expect((await reserve('POST',payload)).status).toBe(200)
 expect((await reserve('POST',{...payload,quantityMinor:'8'})).status).toBe(409)
 expect((await stock('POST',{direction:'out',unit:'piece',quantityMinor:'4',adjustmentRef:'QA shortage',reason:'Synthetic shortage',confirmed:true})).status).toBe(409)
})
it('release restores only availability, is immutable and retry-safe; order scope enforced',async()=>{
 expect((await reserve('POST',{...payload,orderId:'nonexistent',reservationRef:'QA wrong'})).status).toBe(404)
 expect((await reserve('GET',undefined,reservationId,'warehouse-b','b','sb')).status).toBe(404)
 expect((await reserve('PATCH',{reason:'Release order',confirmed:true},reservationId,'ops-a')).status).toBe(404)
 const release={reason:'Synthetic release',confirmed:true}
 const r=await reserve('PATCH',release,reservationId);expect(r.status).toBe(200);expect((await r.json()).data.stock).toMatchObject({onHandMinor:'10',reservedMinor:'0',availableMinor:'10'})
 expect((await reserve('PATCH',release,reservationId)).status).toBe(200)
 expect((await reserve('PATCH',{...release,reason:'Different reason'},reservationId)).status).toBe(409)
 const next=await reserve('POST',{...payload,reservationRef:'QA new reservation',quantityMinor:'10'});expect(next.status).toBe(201)
 expect((await next.json()).data.stock.availableMinor).toBe('0')
})
