// Disposable synthetic-only development database. Never accepts a DSN or
// identity from the request. Its runtime role cannot write business records.
import { PGlite } from '@electric-sql/pglite'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { apiError } from './core-api'
import { createManagementHandler } from './management-kpis'

export function allowLocalManagementQA(request:Request, mode:string|undefined, enabled:string|undefined) {
 const url=new URL(request.url),host=request.headers.get('host')
 // Next dev normalizes the Request URL to localhost and adds forwarding
 // metadata even for a direct loopback request. Only accept its exact local values.
 return mode==='development' && enabled==='1' && ['localhost','127.0.0.1'].includes(url.hostname) &&
  host===('127.0.0.1:'+url.port) && request.headers.get('forwarded')===null &&
  [null,host].includes(request.headers.get('x-forwarded-host')) &&
  [null,'127.0.0.1'].includes(request.headers.get('x-forwarded-for')) &&
  [null,'same-origin','none'].includes(request.headers.get('sec-fetch-site'))

}
export async function runLocalManagementQA(request:Request):Promise<Response> {
 const db=new PGlite()
 try {
  const dir=join(process.cwd(),'db','migrations')
  for(const file of (await readdir(dir)).filter(n=>n.endsWith('.sql')).sort())await db.exec(await readFile(join(dir,file),'utf8'))
  await db.exec(`CREATE ROLE management_local_qa NOLOGIN NOSUPERUSER NOBYPASSRLS;
   GRANT USAGE ON SCHEMA operations_core TO management_local_qa;
   GRANT SELECT ON ALL TABLES IN SCHEMA operations_core TO management_local_qa;
   -- Authorization repository uses FOR SHARE, requiring UPDATE privilege on core rows.
   GRANT UPDATE ON operations_core.organization,operations_core.site,operations_core.membership TO management_local_qa;
   INSERT INTO operations_core.organization(id,name) VALUES ('qa','Synthetic QA'),('other','Other synthetic tenant');
   INSERT INTO operations_core.site(organization_id,id,name) VALUES ('qa','sa','Synthetic A'),('other','sb','Synthetic B');
   INSERT INTO operations_core.membership(organization_id,id,subject,role,organization_wide) VALUES ('qa','manager','qa-manager','manager',true);
   INSERT INTO operations_core.employee(organization_id,id,site_id,employee_code,display_name) VALUES ('qa','p1','sa','P1','Fictional person 1'),('qa','p2','sa','P2','Fictional person 2'),('other','p3','sb','P3','Other tenant');
   INSERT INTO operations_core.crm_account(organization_id,id,site_id,name,name_key) VALUES ('qa','account','sa','Fictional account','fictional account');
   INSERT INTO operations_core.crm_opportunity(organization_id,id,site_id,account_id,owner_membership_id,title,stage,next_action,next_action_at)
    VALUES ('qa','opp','sa','account','manager','Fictional opportunity','lead','QA discovery','2026-12-24T12:00:00Z');
   INSERT INTO operations_core.finance_cash_movement(organization_id,id,site_id,direction,currency,amount_minor,statement_ref,reference_key,occurred_on,evidence_label,confirmed_by)
    VALUES ('qa','cash','sa','in','CLP',2500,'synthetic cash','synthetic cash','2026-12-23','fictional statement','qa-manager');
   INSERT INTO operations_core.inventory_item(organization_id,id,site_id,sku,sku_key,name,unit,created_by)
    VALUES ('qa','item','sa','QA-ITEM','qa-item','Fictional item','piece','qa-manager');
   INSERT INTO operations_core.inventory_warehouse(organization_id,id,site_id,code,code_key,name,created_by)
    VALUES ('qa','warehouse','sa','QA','qa','Fictional warehouse','qa-manager');
   INSERT INTO operations_core.inventory_location(organization_id,id,site_id,warehouse_id,code,code_key,name,created_by)
    VALUES ('qa','location','sa','warehouse','SHELF','shelf','Fictional location','qa-manager');
   INSERT INTO operations_core.inventory_adjustment(organization_id,id,site_id,item_id,location_id,unit,direction,quantity_minor,adjustment_ref,reference_key,reason,request_digest,recorded_by)
    VALUES ('qa','adjustment','sa','item','location','piece','in',5,'synthetic adjustment','synthetic adjustment','QA seed',repeat('0',64),'qa-manager');
   SET ROLE management_local_qa;`)
  return await createManagementHandler({
    sessions:{readVerifiedSession:async()=>({subject:'qa-manager',activeOrganizationId:'qa',expiresAt:new Date(Date.now()+60_000).toISOString(),revoked:false})},
    pool:{connect:async()=>({query:<T>(sql:string,params?:readonly unknown[])=>db.query<T>(sql,params?[...params]:undefined),release:async()=>{}})}
  })(request)
 }catch{return apiError(503)}finally{await db.close()}
}
