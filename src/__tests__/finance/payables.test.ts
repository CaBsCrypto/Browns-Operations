// @vitest-environment node
import {PGlite} from '@electric-sql/pglite'
import {beforeAll,afterAll,it,expect} from 'vitest'
import {readFileSync,readdirSync} from 'node:fs'
import {createPayablesHandler} from '../../lib/server/finance-payables'
import {createReceivablesHandler} from '../../lib/server/finance-documents'
import {withTenantTransaction} from '../../lib/server/tenant-transaction'
import type {ApiDependencies} from '../../lib/server/core-api'
let db:PGlite,pool:ApiDependencies['pool']
const now=()=>new Date('2026-12-23T06:00Z')
const session=(subject='finance-a',org='a')=>({subject,activeOrganizationId:org,expiresAt:'2026-12-23T10:00Z',revoked:false})
const deps=(subject='finance-a',org='a')=>({sessions:{readVerifiedSession:async()=>session(subject,org)},pool,now,allowedOrigin:'https://qa.invalid'})
const handler=(subject='finance-a',org='a')=>createPayablesHandler(deps(subject,org))
const req=(method:string,body?:unknown,query='',site='sa')=>new Request('https://qa.invalid/payable?siteId='+site+query,{method,headers:{origin:'https://qa.invalid','content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})})
const expense={documentRef:'QA-EXP-001',category:'services',counterpartyLabel:'Fictional provider',currency:'USD',totalMinor:'12345',issuedOn:'2026-12-23',dueOn:'2027-01-15'}
let id:string,id2:string
beforeAll(async()=>{
 db=new PGlite()
 for(const name of readdirSync('db/migrations').filter(x=>x.endsWith('.sql')).sort())await db.exec(readFileSync('db/migrations/'+name,'utf8'))
 await db.exec(`CREATE ROLE payable_qa NOLOGIN NOSUPERUSER NOBYPASSRLS;
 GRANT USAGE ON SCHEMA operations_core TO payable_qa;
 GRANT SELECT,UPDATE ON operations_core.organization,operations_core.site,operations_core.membership,operations_core.membership_site TO payable_qa;
 GRANT SELECT,INSERT ON operations_core.finance_document,operations_core.finance_payable_decision,operations_core.audit_event TO payable_qa;
 INSERT INTO operations_core.organization(id,name) VALUES('a','A'),('b','B');
 INSERT INTO operations_core.site(organization_id,id,name) VALUES('a','sa','A'),('a','sa2','A2'),('b','sb','B');
 INSERT INTO operations_core.membership(organization_id,id,subject,role,organization_wide) VALUES('a','f','finance-a','finance',false),('a','s','sales-a','sales',true),('b','bm','manager-b','manager',true),('a','m','manager-a','manager',false);
 INSERT INTO operations_core.membership_site(organization_id,membership_id,site_id) VALUES('a','f','sa'),('a','m','sa');
 SET ROLE payable_qa;`)
 pool={connect:async()=>({query:<T>(q:string,p?:readonly unknown[])=>db.query<T>(q,p?[...p]:undefined),release:async()=>{}})}
},30000)
afterAll(async()=>db?.close())
it('creates categorized immutable pending expenses, rejects invalid monetary amounts and duplicates',async()=>{
 const r=await handler()(req('POST',expense));expect(r.status).toBe(201);const x=(await r.json()).data;id=x.id
 expect(x).toMatchObject({kind:'payable',approval:'pending',category:'services',currency:'USD',totalMinor:'12345'})
 expect((await handler()(req('POST',{...expense,documentRef:'qa-exp-001'}))).status).toBe(409)
 for(const invalid of [{category:'arbitrary'},{totalMinor:'0'},{totalMinor:1.5},{currency:'BTC'},{dueOn:'2026-12-20'}])expect((await handler()(req('POST',{...expense,...invalid}))).status).toBe(400)
 const second=await handler()(req('POST',{...expense,documentRef:'QA-EXP-002',currency:'CLP',totalMinor:'50000'}));expect(second.status).toBe(201);id2=(await second.json()).data.id
})
it('manager can review pending items only; no finance history or receivables access',async()=>{
 expect((await handler('sales-a')(req('GET'))).status).toBe(404)
 expect((await handler('manager-a')(req('GET'))).status).toBe(404)
 expect((await createReceivablesHandler(deps('manager-a'))(req('GET'))).status).toBe(404)
 const queue=await handler('manager-a')(req('GET',undefined,'&review=true'));expect((await queue.json()).data.documents).toHaveLength(2)
 expect((await handler('manager-a')(req('GET',undefined,'&review=true','sa2'))).status).toBe(404)
 expect((await handler('manager-b','b')(req('GET',undefined,'&review=true&id='+id,'sb'))).status).toBe(404)
})
it('requires independent decision even after role change; immutable approve and reject once',async()=>{
 const approve={decision:'approved',reason:'Validated fictional supporting document'}
 expect((await handler()(req('PATCH',approve,'&id='+id))).status).toBe(404)
 await db.exec("RESET ROLE; UPDATE operations_core.membership SET role='manager' WHERE id='f'; SET ROLE payable_qa;")
 expect((await handler()(req('PATCH',approve,'&id='+id))).status).toBe(403)
 await db.exec("RESET ROLE; UPDATE operations_core.membership SET role='finance' WHERE id='f'; SET ROLE payable_qa;")
 const r=await handler('manager-a')(req('PATCH',approve,'&id='+id));expect(r.status).toBe(200);expect((await r.json()).data.approval).toBe('approved')
 expect((await handler('manager-a')(req('PATCH',{decision:'rejected',reason:'Second decision'},'&id='+id))).status).toBe(409)
 expect((await handler('manager-a')(req('PATCH',{decision:'rejected',reason:'Synthetic rejection'},'&id='+id2))).status).toBe(200)
 const list=await handler()(req('GET',undefined,'&status=approved'))
 expect((await list.json()).data.documents).toMatchObject([{id,approval:'approved'}])
 expect((await (await handler('manager-a')(req('GET',undefined,'&review=true'))).json()).data.documents).toEqual([])
 await expect(withTenantTransaction(pool,session(),sql=>sql.query("DELETE FROM operations_core.finance_payable_decision WHERE document_id=$1",[id]),now)).rejects.toThrow()
})
