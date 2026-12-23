// @vitest-environment node
import {PGlite} from '@electric-sql/pglite'
import {beforeAll,afterAll,it,expect,describe} from 'vitest'
import {readFileSync,readdirSync} from 'node:fs'
import {createCrmDirectoryHandler} from '../../lib/server/crm-directory'
import {withTenantTransaction} from '../../lib/server/tenant-transaction'
import type {ApiDependencies} from '../../lib/server/core-api'
let db:PGlite,pool:ApiDependencies['pool']
const now=()=>new Date('2026-12-23T06:00Z')
const h=(subject='sales-a',org='a')=>createCrmDirectoryHandler({sessions:{readVerifiedSession:async()=>({subject,activeOrganizationId:org,expiresAt:'2026-12-23T10:00Z',revoked:false})},pool,now,allowedOrigin:'https://qa.invalid'})
const req=(method:string,query:string,body?:unknown,origin='https://qa.invalid')=>new Request('https://qa.invalid/crm?'+query,{method,headers:{origin,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})})
let accountId:string,contactId:string
beforeAll(async()=>{
 db=new PGlite()
 for(const name of readdirSync('db/migrations').filter(x=>x.endsWith('.sql')).sort())await db.exec(readFileSync('db/migrations/'+name,'utf8'))
 await db.exec(`CREATE ROLE crm_qa NOLOGIN NOSUPERUSER NOBYPASSRLS;
 GRANT USAGE ON SCHEMA operations_core TO crm_qa;
 GRANT SELECT,UPDATE ON operations_core.organization,operations_core.site,operations_core.membership,operations_core.membership_site TO crm_qa;
 GRANT SELECT,INSERT,UPDATE ON operations_core.crm_account,operations_core.crm_contact TO crm_qa;
 GRANT SELECT,INSERT ON operations_core.audit_event TO crm_qa;
 INSERT INTO operations_core.organization(id,name) VALUES('a','A'),('b','B');
 INSERT INTO operations_core.site(organization_id,id,name) VALUES('a','sa','A'),('a','sa2','A2'),('b','sb','B');
 INSERT INTO operations_core.membership(organization_id,id,subject,role,organization_wide) VALUES('a','ma','sales-a','sales',false),('a','hr','hr-a','hr',true),('b','mb','sales-b','sales',true);
 INSERT INTO operations_core.membership_site(organization_id,membership_id,site_id) VALUES('a','ma','sa');
 SET ROLE crm_qa;`)
 pool={connect:async()=>({query:<T>(q:string,p?:readonly unknown[])=>db.query<T>(q,p?[...p]:undefined),release:async()=>{}})}
},30000)
afterAll(async()=>db?.close())
describe('CRM scoped account and contact directory',()=>{
 it('creates accounts with normalized name and reference deduplication',async()=>{
  const result=await h()(req('POST','siteId=sa&kind=accounts',{name:'Synthetic Company',reference:'QA-001'}));expect(result.status).toBe(201)
  accountId=(await result.json()).data.id
  for(const input of [{name:'synthetic  company',reference:null},{name:'Different',reference:'qa-001'}])expect((await h()(req('POST','siteId=sa&kind=accounts',input))).status).toBe(409)
  const search=await h()(req('GET','siteId=sa&kind=accounts&q=qa-001'))
  expect((await search.json()).data.accounts).toMatchObject([{id:accountId,name:'Synthetic Company'}])
 })
 it('contacts belong to the authorized account and normalize email for duplicates',async()=>{
  const body={accountId,name:'Synthetic Contact',email:'demo@example.invalid',phone:'+56 000 000'}
  const result=await h()(req('POST','siteId=sa&kind=contacts',body));expect(result.status).toBe(201);contactId=(await result.json()).data.id
  expect((await h()(req('POST','siteId=sa&kind=contacts',{...body,name:'Another',email:'DEMO@EXAMPLE.INVALID'}))).status).toBe(409)
  const search=await h()(req('GET','siteId=sa&kind=contacts&accountId='+accountId+'&q=example.invalid'))
  expect((await search.json()).data.contacts).toMatchObject([{id:contactId,email:'demo@example.invalid'}])
 })
 it('denies other site, ungranted role and cross-tenant account access',async()=>{
  expect((await h()(req('GET','siteId=sa2&kind=accounts'))).status).toBe(404)
  expect((await h('hr-a')(req('GET','siteId=sa&kind=contacts'))).status).toBe(404)
  expect((await h('sales-b','b')(req('POST','siteId=sb&kind=contacts',{accountId,name:'Cross',email:null,phone:null}))).status).toBe(404)
  expect((await (await h('sales-b','b')(req('GET','siteId=sb&kind=accounts'))).json()).data.accounts).toEqual([])
 })
 it('allows an independent customer key in another organization, preserves audit',async()=>{
  const other=await h('sales-b','b')(req('POST','siteId=sb&kind=accounts',{name:'Synthetic Company',reference:'QA-001'}))
  expect(other.status).toBe(201)
  const audit=await withTenantTransaction(pool,{subject:'sales-a',activeOrganizationId:'a',expiresAt:'2026-12-23T09:00Z',revoked:false},
   sql=>sql.query('SELECT resource_type,resource_id FROM operations_core.audit_event ORDER BY resource_type'),now)
  expect(audit.rows).toEqual([{resource_type:'crm_account',resource_id:accountId},{resource_type:'crm_contact',resource_id:contactId}])
 })
 it('validates edits, deactivation and same origin',async()=>{
  expect((await h()(req('PATCH','siteId=sa&kind=contacts&id='+contactId,{name:'Renamed',email:null,phone:null,active:false}))).status).toBe(200)
  expect((await (await h()(req('GET','siteId=sa&kind=contacts'))).json()).data.contacts).toEqual([])
  expect((await h()(req('PATCH','siteId=sa&kind=accounts&id='+accountId,{name:'Renamed account',reference:'QA-001',active:true}))).status).toBe(200)
  expect((await h()(req('POST','siteId=sa&kind=accounts',{name:'Cross origin',reference:null},'https://other.invalid'))).status).toBe(403)
  expect((await h()(req('POST','siteId=sa&kind=contacts',{accountId,name:'Bad',email:'not-email',phone:null}))).status).toBe(400)
 })
})
