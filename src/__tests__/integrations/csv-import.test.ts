// @vitest-environment node
import {PGlite} from '@electric-sql/pglite'
import {beforeAll,afterAll,it,expect} from 'vitest'
import {readFileSync,readdirSync} from 'node:fs'
import {createCsvImportHandler} from '../../lib/server/csv-import'
import {parseCsv} from '../../lib/integrations/csv'
import {withTenantTransaction} from '../../lib/server/tenant-transaction'
import type {ApiDependencies} from '../../lib/server/core-api'
let db:PGlite,pool:ApiDependencies['pool'];let failAudit=false
const now=()=>new Date('2026-12-23T06:00Z')
const session=(subject='hr',org='a')=>({subject,activeOrganizationId:org,expiresAt:'2026-12-23T10:00Z',revoked:false})
const call=(kind:string,mode:string,body:unknown,subject='hr',org='a',site='sa')=>createCsvImportHandler({sessions:{readVerifiedSession:async()=>session(subject,org)},pool,now,allowedOrigin:'https://qa.invalid'})(new Request('https://qa.invalid/csv?siteId='+site+'&kind='+kind+'&mode='+mode,{method:'POST',headers:{origin:'https://qa.invalid','content-type':'application/json'},body:JSON.stringify(body)}))
beforeAll(async()=>{
 db=new PGlite()
 for(const n of readdirSync('db/migrations').filter(x=>x.endsWith('.sql')).sort())await db.exec(readFileSync('db/migrations/'+n,'utf8'))
 await db.exec(`CREATE ROLE import_qa NOLOGIN NOSUPERUSER NOBYPASSRLS;
 GRANT USAGE ON SCHEMA operations_core TO import_qa;
 GRANT SELECT,UPDATE ON operations_core.organization,operations_core.site,operations_core.membership,operations_core.membership_site TO import_qa;
 GRANT SELECT,INSERT ON operations_core.employee,operations_core.crm_account,operations_core.inventory_item,operations_core.csv_import_batch,operations_core.audit_event TO import_qa;
 INSERT INTO operations_core.organization(id,name) VALUES('a','A'),('b','B');
 INSERT INTO operations_core.site(organization_id,id,name) VALUES('a','sa','A'),('a','sa2','A2'),('b','sb','B');
 INSERT INTO operations_core.membership(organization_id,id,subject,role,organization_wide) VALUES('a','hr','hr','hr',false),('a','s','sales','sales',true),('a','w','warehouse','warehouse',true),('a','admin','admin','admin',true),('b','hr','hr-b','hr',true);
 INSERT INTO operations_core.membership_site(organization_id,membership_id,site_id) VALUES('a','hr','sa');
 SET ROLE import_qa;`)
 pool={connect:async()=>({query:<T>(q:string,p?:readonly unknown[])=>{if(failAudit&&q.startsWith('INSERT INTO operations_core.audit_event'))throw Error('Synthetic audit failure');return db.query<T>(q,p?[...p]:undefined)},release:async()=>{}})}
},30000)
afterAll(async()=>db?.close())
it('CSV grammar quoted comma, escaped quote and malformed inputs',()=>{
 expect(parseCsv('\uFEFFCode,Name\r\nA,"A, B"\r\nB,"He said ""hi"""')).toEqual([['Code','Name'],['A','A, B'],['B','He said "hi"']])
 for(const value of ['Code,Name\nA,"bad','A,B\nC,"D"x','A,B\n"X"x,D','A,B\nC,D\rE,F'])expect(()=>parseCsv(value)).toThrow()
})
it('preview invalid rows, duplicates and all-or-nothing commit; no role escalation',async()=>{
 const mapping={code:'ID',displayName:'Nombre'},csv='ID,Nombre\nQA-1,Fictional One\nQA-2,Fictional Two'
 const bad=await call('employees','preview',{csv:csv+'\nQA-1,Duplicate\nQA-3,=SUM(1)\nQA-4',mapping})
 expect((await bad.json()).data.report).toEqual([{line:2,status:'ready'},{line:3,status:'ready'},{line:4,status:'duplicate_in_file'},{line:5,status:'invalid_row'},{line:6,status:'invalid_row'}])
 const p=(await (await call('employees','preview',{csv,mapping})).json()).data
 expect(p.ready).toBe(true);expect(p.importedCount).toBe(0)
 const params={csv,mapping,previewDigest:p.previewDigest,confirmed:true}
 expect((await call('employees','commit',{...params,csv:csv+'\nQA-4,Other'})).status).toBe(400)
 expect((await call('employees','commit',params,'admin')).status).toBe(404)
 expect((await call('employees','commit',params,'hr-b','b','sb')).status).toBe(400)
 failAudit=true;try{expect((await call('employees','commit',params)).status).toBe(503)}finally{failAudit=false}
 expect((await withTenantTransaction(pool,session(),sql=>sql.query('SELECT id FROM operations_core.employee'),now)).rows).toEqual([])
 const r=await call('employees','commit',params);expect(r.status).toBe(201);const d=(await r.json()).data;expect(d.importedCount).toBe(2)
 expect((await (await call('employees','commit',params)).json()).data).toMatchObject({batchId:d.batchId,replay:true})
 expect((await (await call('employees','preview',{csv,mapping})).json()).data.ready).toBe(false)
 expect((await call('employees','preview',{csv,mapping},'hr','a','sa2')).status).toBe(404)
})
it('CRM and SKU mappings match domain uniqueness; preview stale after conflicting import',async()=>{
 const account={csv:'Company,Ref\nFictional A,R1',mapping:{name:'Company',reference:'Ref'}}
 const a=(await (await call('accounts','preview',account,'sales')).json()).data
 expect((await call('accounts','commit',{...account,previewDigest:a.previewDigest,confirmed:true},'sales')).status).toBe(201)
 const duplicate={...account,csv:'Company,Ref\nfictional a,R2'};expect((await (await call('accounts','preview',duplicate,'sales')).json()).data.ready).toBe(false)
 const item={csv:'Code,Label,Unit\nSKU1,Part,piece',mapping:{sku:'Code',name:'Label',unit:'Unit'}}
 const old=(await (await call('items','preview',item,'warehouse')).json()).data
 const newer={...item,csv:'Code,Label,Unit\nsku1,Other,piece'}
 const p=(await (await call('items','preview',newer,'warehouse')).json()).data
 expect((await call('items','commit',{...newer,previewDigest:p.previewDigest,confirmed:true},'warehouse')).status).toBe(201)
 expect((await call('items','commit',{...item,previewDigest:old.previewDigest,confirmed:true},'warehouse')).status).toBe(409)
 expect((await call('items','preview',{...item,csv:'Code,Label,Unit\nSKU2,Part,unknown'},'warehouse').then(r=>r.json())).data.ready).toBe(false)
})
