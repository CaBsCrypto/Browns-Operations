// @vitest-environment node
import {PGlite} from '@electric-sql/pglite'
import {beforeAll,afterAll,it,expect} from 'vitest'
import {readFileSync,readdirSync} from 'node:fs'
import {createInventoryCatalogHandler} from '../../lib/server/inventory-catalog'
import {quantity,quantityFromMajor,quantityToMajor,addQuantity} from '../../lib/inventory/quantity'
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
 GRANT SELECT,INSERT ON operations_core.inventory_item,operations_core.inventory_warehouse,operations_core.inventory_location,operations_core.audit_event TO inventory_qa;
 INSERT INTO operations_core.organization(id,name) VALUES('a','A'),('b','B');
 INSERT INTO operations_core.site(organization_id,id,name) VALUES('a','sa','A'),('a','sa2','A2'),('b','sb','B');
 INSERT INTO operations_core.membership(organization_id,id,subject,role,organization_wide) VALUES('a','w','warehouse-a','warehouse',false),('a','o','ops-a','operations',true),('a','s','sales-a','sales',true),('b','w','warehouse-b','warehouse',true),('a','w2','warehouse-a2','warehouse',true);
 INSERT INTO operations_core.membership_site(organization_id,membership_id,site_id) VALUES('a','w','sa');
 SET ROLE inventory_qa;`)
 pool={connect:async()=>({query:<T>(q:string,p?:readonly unknown[])=>db.query<T>(q,p?[...p]:undefined),release:async()=>{}})}
},30000)
afterAll(async()=>db?.close())
it('exact measured quantities, integer pieces, no unit conversion or float',()=>{
 expect(quantityFromMajor('kg','0.125')).toEqual({unit:'kg',minor:'125'})
 expect(quantityToMajor(addQuantity(quantity('kg','125'),quantity('kg','900')))).toBe('1.025')
 expect(quantityFromMajor('piece','9007199254740993').minor).toBe('9007199254740993')
 for(const v of ['1.0000','-1','1e3','1\n','01'])expect(()=>quantityFromMajor('kg',v)).toThrow()
 expect(()=>quantityFromMajor('piece','1.5')).toThrow()
 expect(()=>addQuantity(quantity('kg','1'),quantity('l','1'))).toThrow()
 expect(()=>addQuantity(quantity('piece','999999999999999999'),quantity('piece','1'))).toThrow()
})
it('SKU normalization, scoped search, warehouse writes and read-only operations',async()=>{
 const item={sku:'QA-001',name:'Fictional component',unit:'piece'}
 const created=await call('POST','kind=items',item);expect(created.status).toBe(201)
 const id=(await created.json()).data.id
 expect((await call('POST','kind=items',{...item,sku:' qa-001 '})).status).toBe(409)
 expect((await call('POST','kind=items',{...item,sku:'QA-002',unit:'unknown'})).status).toBe(400)
 expect((await call('POST','kind=items',{...item,sku:'QA-002'},'ops-a')).status).toBe(404)
 const read=await call('GET','kind=items&search=qa-001',undefined,'ops-a');expect(read.status).toBe(200)
 expect((await read.json()).data.records).toEqual([{id,sku:'QA-001',name:item.name,unit:'piece',createdBy:'warehouse-a'}])
 expect((await call('GET','kind=items&id='+id,undefined,'warehouse-b','b','sb')).status).toBe(404)
 expect((await call('GET','kind=items',undefined,'sales-a')).status).toBe(404)
 expect((await call('GET','kind=items',undefined,'warehouse-a','a','sa2')).status).toBe(404)
 // Same SKU in a distinct site is an independent catalog record.
 expect((await call('POST','kind=items',item,'warehouse-a2','a','sa2')).status).toBe(201)
 await expect(withTenantTransaction(pool,session(),sql=>sql.query("UPDATE operations_core.inventory_item SET unit='kg' WHERE id=$1",[id]),now)).rejects.toThrow()
})
it('location belongs to warehouse and same site; duplicate within warehouse blocked',async()=>{
 const data={code:'W-01',name:'Fictional warehouse'}
 const w=await call('POST','kind=warehouses',data);expect(w.status).toBe(201);const warehouseId=(await w.json()).data.id
 const location={code:'R-01',name:'Shelf one',warehouseId}
 expect((await call('POST','kind=locations',location,'warehouse-a2','a','sa2')).status).toBe(404)
 expect((await call('POST','kind=locations',location,'warehouse-b','b','sb')).status).toBe(404)
 expect((await call('POST','kind=locations',location)).status).toBe(201)
 expect((await call('POST','kind=locations',{...location,code:'r-01'})).status).toBe(409)
 const list=await call('GET','kind=locations&warehouseId='+warehouseId)
 expect((await list.json()).data.records).toMatchObject([{warehouseId,code:'R-01'}])
 const other=await call('POST','kind=warehouses',{...data,code:'W-02'});expect(other.status).toBe(201)
 expect((await call('POST','kind=locations',{...location,warehouseId:(await other.json()).data.id})).status).toBe(201)
})
