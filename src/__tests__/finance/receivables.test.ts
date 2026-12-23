// @vitest-environment node
import {PGlite} from '@electric-sql/pglite'
import {beforeAll,afterAll,it,expect} from 'vitest'
import {readFileSync,readdirSync} from 'node:fs'
import {createReceivablesHandler} from '../../lib/server/finance-documents'
import {withTenantTransaction} from '../../lib/server/tenant-transaction'
import type {ApiDependencies} from '../../lib/server/core-api'
let db:PGlite,pool:ApiDependencies['pool']
const now=()=>new Date('2026-12-23T06:00Z')
const session=(subject='finance-a',org='a')=>({subject,activeOrganizationId:org,expiresAt:'2026-12-23T10:00Z',revoked:false})
const handler=(subject='finance-a',org='a')=>createReceivablesHandler({sessions:{readVerifiedSession:async()=>session(subject,org)},pool,now,allowedOrigin:'https://qa.invalid'})
const req=(method:string,body?:unknown,query='',site='sa')=>new Request('https://qa.invalid/receivable?siteId='+site+query,{method,headers:{origin:'https://qa.invalid','content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})})
const doc={orderId:'w',documentRef:'QA-DOC-001',issuedOn:'2026-12-23',dueOn:'2027-01-15'}
let id:string
beforeAll(async()=>{
 db=new PGlite()
 for(const name of readdirSync('db/migrations').filter(x=>x.endsWith('.sql')).sort())await db.exec(readFileSync('db/migrations/'+name,'utf8'))
 await db.exec(`CREATE ROLE finance_qa NOLOGIN NOSUPERUSER NOBYPASSRLS;
 GRANT USAGE ON SCHEMA operations_core TO finance_qa;
 GRANT SELECT,UPDATE ON operations_core.organization,operations_core.site,operations_core.membership,operations_core.membership_site,operations_core.work_order TO finance_qa;
 GRANT SELECT ON operations_core.quote_acceptance TO finance_qa;
 GRANT SELECT,INSERT ON operations_core.finance_document,operations_core.audit_event TO finance_qa;
 INSERT INTO operations_core.organization(id,name) VALUES('a','A'),('b','B');
 INSERT INTO operations_core.site(organization_id,id,name) VALUES('a','sa','A'),('a','sa2','A2'),('b','sb','B');
 INSERT INTO operations_core.membership(organization_id,id,subject,role,organization_wide) VALUES('a','f','finance-a','finance',false),('a','s','sales-a','sales',true),('b','bf','finance-b','finance',true),('a','m','manager-a','manager',true);
 INSERT INTO operations_core.membership_site(organization_id,membership_id,site_id) VALUES('a','f','sa');
 INSERT INTO operations_core.crm_account(organization_id,id,site_id,name,name_key) VALUES('a','a1','sa','A1','a1');
 INSERT INTO operations_core.crm_opportunity(organization_id,id,site_id,account_id,owner_membership_id,title,stage,next_action,next_action_at) VALUES('a','opp','sa','a1','s','Opp','won',NULL,NULL),('a','opp2','sa','a1','s','Opp2','won',NULL,NULL);
 INSERT INTO operations_core.crm_quote(organization_id,id,site_id,opportunity_id,currency) VALUES('a','q','sa','opp','CLP'),('a','q2','sa','opp2','USD');
 INSERT INTO operations_core.crm_quote_version(organization_id,quote_id,revision,valid_until,total_minor,created_by) VALUES('a','q',1,'2026-12-30T00:00Z',9007199254740993,'sales-a'),('a','q2',1,'2026-12-30T00:00Z',100,'sales-a');
 INSERT INTO operations_core.work_order(organization_id,id,site_id,opportunity_id,account_id,quote_id,quote_revision,currency,total_minor) VALUES('a','w','sa','opp','a1','q',1,'CLP',9007199254740993),('a','w2','sa','opp2','a1','q2',1,'USD',100);
 INSERT INTO operations_core.quote_acceptance(organization_id,order_id,accepted_by,acceptance_ref) VALUES('a','w','sales-a','QA'),('a','w2','sales-a','QA2');
 SET ROLE finance_qa;`)
 pool={connect:async()=>({query:<T>(q:string,p?:readonly unknown[])=>db.query<T>(q,p?[...p]:undefined),release:async()=>{}})}
},30000)
afterAll(async()=>db?.close())
it('records one exact receivable from accepted order, not cash or client-supplied amount',async()=>{
 const r=await handler()(req('POST',doc));expect(r.status).toBe(201);const x=(await r.json()).data;id=x.id
 expect(x).toMatchObject({kind:'receivable',orderId:'w',totalMinor:'9007199254740993',currency:'CLP',dueOn:'2027-01-15',approval:'approved'})
 expect(x.cash).toBeUndefined()
 expect((await handler()(req('POST',{...doc,totalMinor:'1'}))).status).toBe(400)
 expect((await handler()(req('POST',{...doc,documentRef:'Other ref'}))).status).toBe(409)
 expect((await handler()(req('POST',{...doc,orderId:'w2',documentRef:'qa-doc-001'}))).status).toBe(409)
})
it('strict dates, no cross-site or other tenant document leak, restricted financial role',async()=>{
 for(const bad of [{...doc,issuedOn:'2026-02-30'},{...doc,dueOn:'2026-12-20'},{...doc,dueOn:'2027-01-15\n'}])expect((await handler()(req('POST',bad))).status).toBe(400)
 expect((await handler('finance-b','b')(req('POST',doc,'','sb'))).status).toBe(404)
 expect((await handler('finance-b','b')(req('GET',undefined,'&id='+id,'sb'))).status).toBe(404)
 expect((await handler()(req('GET',undefined,'','sa2'))).status).toBe(404)
 for(const actor of ['sales-a','manager-a'])expect((await handler(actor)(req('GET'))).status).toBe(404)
})
it('filters due dates and returns separate currency documents; records immutable audit',async()=>{
 const r=await handler()(req('POST',{...doc,orderId:'w2',documentRef:'QA-USD',dueOn:'2027-02-20'}));expect(r.status).toBe(201)
 expect((await r.json()).data).toMatchObject({currency:'USD',totalMinor:'100'})
 const list=await handler()(req('GET',undefined,'&dueThrough=2027-01-31'))
 expect((await list.json()).data.documents).toMatchObject([{id,currency:'CLP'}])
 const audit=await withTenantTransaction(pool,session(),async(sql)=>sql.query("SELECT resource_type FROM operations_core.audit_event WHERE resource_type='finance_receivable'"),now)
 expect(audit.rows).toHaveLength(2)
 await expect(withTenantTransaction(pool,session(),sql=>sql.query('UPDATE operations_core.finance_document SET total_minor=1 WHERE id=$1',[id]),now)).rejects.toThrow()
})
