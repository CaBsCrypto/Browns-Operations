// @vitest-environment node
import {PGlite} from '@electric-sql/pglite'
import {beforeAll,afterAll,it,expect} from 'vitest'
import {readFileSync,readdirSync} from 'node:fs'
import {createInventoryCatalogHandler} from '../../lib/server/inventory-catalog'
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
 GRANT SELECT,INSERT ON operations_core.inventory_item,operations_core.inventory_warehouse,operations_core.inventory_location,operations_core.inventory_purchase,operations_core.inventory_purchase_line,operations_core.inventory_receipt,operations_core.inventory_adjustment,operations_core.audit_event TO inventory_qa;
 GRANT SELECT,INSERT,UPDATE ON operations_core.inventory_purchase_guard,operations_core.inventory_position_guard TO inventory_qa;
 GRANT SELECT ON operations_core.logistics_return,operations_core.logistics_shipment,operations_core.logistics_shipment_event,operations_core.inventory_reservation,operations_core.inventory_reservation_release,operations_core.inventory_active_reservation,operations_core.inventory_kardex TO inventory_qa;
 INSERT INTO operations_core.organization(id,name) VALUES('a','A'),('b','B');
 INSERT INTO operations_core.site(organization_id,id,name) VALUES('a','sa','A'),('a','sa2','A2'),('b','sb','B');
 INSERT INTO operations_core.membership(organization_id,id,subject,role,organization_wide) VALUES('a','w','warehouse-a','warehouse',false),('a','o','ops-a','operations',true),('a','s','sales-a','sales',true),('b','w','warehouse-b','warehouse',true),('a','w2','warehouse-a2','warehouse',true);
 INSERT INTO operations_core.membership_site(organization_id,membership_id,site_id) VALUES('a','w','sa');
 SET ROLE inventory_qa;`)
 pool={connect:async()=>({query:<T>(q:string,p?:readonly unknown[])=>db.query<T>(q,p?[...p]:undefined),release:async()=>{}})}
},30000)
afterAll(async()=>db?.close())
const purchase=(method:string,id:string|undefined,body?:unknown,subject='warehouse-a',org='a',site='sa')=>createPurchaseHandler({sessions:{readVerifiedSession:async()=>session(subject,org)},pool,now,allowedOrigin:'https://qa.invalid'})(new Request('https://qa.invalid/purchase?siteId='+site+(id?'&id='+id:''),{method,headers:{origin:'https://qa.invalid','content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})}))
let item:string,loc:string
const stock=(method:string,body?:unknown,subject='warehouse-a',org='a',site='sa')=>createStockHandler({sessions:{readVerifiedSession:async()=>session(subject,org)},pool,now,allowedOrigin:'https://qa.invalid'})(new Request('https://qa.invalid/stock?siteId='+site+'&id='+item+'&locationId='+loc,{method,headers:{origin:'https://qa.invalid','content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})}))
it('actual confirmed receipt contributes once to kardex, not the ordered total',async()=>{
 item=(await (await call('POST','kind=items',{sku:'QA-K',name:'Material',unit:'kg'})).json()).data.id
 const w=(await (await call('POST','kind=warehouses',{code:'W',name:'Warehouse'})).json()).data.id
 loc=(await (await call('POST','kind=locations',{code:'L',name:'Location',warehouseId:w})).json()).data.id
 const po=(await (await purchase('POST',undefined,{purchaseRef:'QA PO',supplierLabel:'Fictional supplier',lines:[{itemId:item,unit:'kg',quantityMinor:'2500'}]})).json()).data
 expect((await (await stock('GET')).json()).data.onHandMinor).toBe('0')
 const receipt={lineId:po.lines[0].id,locationId:loc,unit:'kg',quantityMinor:'1250',receiptRef:'QA receipt',confirmed:true}
 expect((await purchase('PATCH',po.id,receipt)).status).toBe(201)
 expect((await purchase('PATCH',po.id,receipt)).status).toBe(200)
 const result=(await (await stock('GET',undefined,'ops-a')).json()).data
 expect(result).toMatchObject({onHandMinor:'1250',availableMinor:'1250',unit:'kg',events:[{source_kind:'receipt',quantity_minor:'1250'}]})
})
it('adjustments exact, append only, traceable; reject negatives and duplicate conflict',async()=>{
 const base={direction:'out',unit:'kg',quantityMinor:'250',adjustmentRef:'QA counted shortage',reason:'Synthetic count difference',confirmed:true}
 const r=await stock('POST',base);expect(r.status).toBe(201)
 expect((await r.json()).data.stock.onHandMinor).toBe('1000')
 expect((await stock('POST',base)).status).toBe(200)
 expect((await stock('POST',{...base,quantityMinor:'251'})).status).toBe(409)
 expect((await stock('POST',{...base,adjustmentRef:'QA invalid',quantityMinor:'1001'})).status).toBe(409)
 expect((await stock('POST',{...base,adjustmentRef:'QA invalid',unit:'piece'})).status).toBe(409)
 expect((await stock('POST',base,'ops-a')).status).toBe(404)
 expect((await stock('GET',undefined,'warehouse-b','b','sb')).status).toBe(404)
 const plus=await stock('POST',{...base,direction:'in',quantityMinor:'100',adjustmentRef:'QA addition'});expect(plus.status).toBe(201)
 const s=(await plus.json()).data.stock;expect(s.onHandMinor).toBe('1100');expect(s.events).toHaveLength(3)
 await expect(withTenantTransaction(pool,session(),sql=>sql.query('DELETE FROM operations_core.inventory_adjustment WHERE item_id=$1',[item]),now)).rejects.toThrow()
})
