// @vitest-environment node
import {PGlite} from '@electric-sql/pglite'
import {beforeAll,afterAll,it,expect} from 'vitest'
import {readFileSync,readdirSync} from 'node:fs'
import {createInventoryCatalogHandler} from '../../lib/server/inventory-catalog'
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
 GRANT SELECT,INSERT ON operations_core.inventory_item,operations_core.inventory_warehouse,operations_core.inventory_location,operations_core.inventory_purchase,operations_core.inventory_purchase_line,operations_core.inventory_receipt,operations_core.audit_event TO inventory_qa;
 GRANT SELECT,INSERT,UPDATE ON operations_core.inventory_purchase_guard TO inventory_qa;
 INSERT INTO operations_core.organization(id,name) VALUES('a','A'),('b','B');
 INSERT INTO operations_core.site(organization_id,id,name) VALUES('a','sa','A'),('a','sa2','A2'),('b','sb','B');
 INSERT INTO operations_core.membership(organization_id,id,subject,role,organization_wide) VALUES('a','w','warehouse-a','warehouse',false),('a','o','ops-a','operations',true),('a','s','sales-a','sales',true),('b','w','warehouse-b','warehouse',true),('a','w2','warehouse-a2','warehouse',true);
 INSERT INTO operations_core.membership_site(organization_id,membership_id,site_id) VALUES('a','w','sa');
 SET ROLE inventory_qa;`)
 pool={connect:async()=>({query:<T>(q:string,p?:readonly unknown[])=>db.query<T>(q,p?[...p]:undefined),release:async()=>{}})}
},30000)
afterAll(async()=>db?.close())
const purchase=(method:string,id:string|undefined,body?:unknown,subject='warehouse-a',org='a',site='sa')=>createPurchaseHandler({sessions:{readVerifiedSession:async()=>session(subject,org)},pool,now,allowedOrigin:'https://qa.invalid'})(new Request('https://qa.invalid/purchase?siteId='+site+(id?'&id='+id:''),{method,headers:{origin:'https://qa.invalid','content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})}))
let item:string,loc:string,otherItem:string,pid:string,lid:string
it('creates actual catalog and multi-line order, no cross-site item or unit mismatch',async()=>{
 item=(await (await call('POST','kind=items',{sku:'QA-P',name:'Component',unit:'piece'})).json()).data.id
 otherItem=(await (await call('POST','kind=items',{sku:'QA-K',name:'Material',unit:'kg'})).json()).data.id
 const w=(await (await call('POST','kind=warehouses',{code:'W',name:'Warehouse'})).json()).data.id
 loc=(await (await call('POST','kind=locations',{code:'L',name:'Location',warehouseId:w})).json()).data.id
 const order={purchaseRef:'QA-PO-1',supplierLabel:'Fictional supplier',lines:[{itemId:item,unit:'piece',quantityMinor:'10'},{itemId:otherItem,unit:'kg',quantityMinor:'1250'}]}
 expect((await purchase('POST',undefined,{...order,lines:[{...order.lines[0],unit:'kg'}]})).status).toBe(409)
 expect((await purchase('POST',undefined,order,'warehouse-b','b','sb')).status).toBe(404)
 const r=await purchase('POST',undefined,order);expect(r.status).toBe(201);const d=(await r.json()).data;pid=d.id;lid=d.lines.find((l:{itemId:string})=>l.itemId===item).id
 expect(d.status).toBe('open');expect((await purchase('POST',undefined,order)).status).toBe(409)
})
it('partial receipts and duplicate retry, wrong unit/overreceipt/other scope denied',async()=>{
 const r={lineId:lid,locationId:loc,unit:'piece',quantityMinor:'4',receiptRef:'QA-R1',confirmed:true}
 const first=await purchase('PATCH',pid,r);expect(first.status).toBe(201);const d=(await first.json()).data
 expect(d.purchase.status).toBe('partial');expect(d.purchase.lines.find((l:{id:string})=>l.id===lid).remainingMinor).toBe('6')
 const retry=await purchase('PATCH',pid,r);expect(retry.status).toBe(200);expect((await retry.json()).data.receipt).toEqual(d.receipt)
 expect((await purchase('PATCH',pid,{...r,quantityMinor:'5'})).status).toBe(409)
 expect((await purchase('PATCH',pid,{...r,receiptRef:'QA-R2',quantityMinor:'7'})).status).toBe(409)
 expect((await purchase('PATCH',pid,{...r,receiptRef:'QA-R2',unit:'kg'})).status).toBe(409)
 expect((await purchase('PATCH',pid,r,'ops-a')).status).toBe(404)
 expect((await purchase('PATCH',pid,r,'warehouse-b','b','sb')).status).toBe(404)
 expect((await purchase('PATCH',pid,{...r,receiptRef:'QA-R2',quantityMinor:'6'})).status).toBe(201)
 const p=(await (await purchase('GET',pid,undefined,'ops-a')).json()).data
 const k=p.lines.find((l:{itemId:string})=>l.itemId===otherItem)
 const final=await purchase('PATCH',pid,{...r,lineId:k.id,unit:'kg',quantityMinor:'1250',receiptRef:'QA-R3'});expect(final.status).toBe(201);expect((await final.json()).data.purchase.status).toBe('received')
 await expect(withTenantTransaction(pool,session(),sql=>sql.query('DELETE FROM operations_core.inventory_receipt WHERE purchase_id=$1',[pid]),now)).rejects.toThrow()
})
