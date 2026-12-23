// @vitest-environment node
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, afterAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

let db: PGlite
const tenantA='org-a', tenantB='org-b'
const role='operations_runtime_test'
async function asTenant<T>(tenant:string, run:()=>Promise<T>):Promise<T>{
  await db.exec('BEGIN')
  try {
    await db.exec('SET LOCAL ROLE operations_runtime_test')
    await db.query("SELECT set_config('browns.organization_id', $1, true)",[tenant])
    const result=await run()
    await db.exec('COMMIT')
    return result
  }catch(e){await db.exec('ROLLBACK');throw e}
}
beforeAll(async()=>{
  db=new PGlite()
  await db.exec(readFileSync(resolve(process.cwd(),'db/migrations/001_core.sql'),'utf8'))
  await db.exec(`CREATE ROLE ${role} NOLOGIN NOSUPERUSER NOBYPASSRLS;
    GRANT USAGE ON SCHEMA operations_core TO ${role};
    GRANT SELECT,INSERT,UPDATE ON operations_core.organization,operations_core.site,operations_core.membership,operations_core.membership_site TO ${role};
    GRANT SELECT,INSERT ON operations_core.audit_event TO ${role};
  `)
  await db.query('INSERT INTO operations_core.organization(id,name) VALUES($1,$2),($3,$4)',[tenantA,'Synthetic A',tenantB,'Synthetic B'])
  await db.query('INSERT INTO operations_core.site(organization_id,id,name) VALUES($1,$2,$3),($4,$5,$6)',[tenantA,'site-a','Site A',tenantB,'site-b','Site B'])
  await db.query('INSERT INTO operations_core.membership(organization_id,id,subject,role) VALUES($1,$2,$3,$4),($5,$6,$7,$8)',[tenantA,'m-a','person-a','employee',tenantB,'m-b','person-b','employee'])
},30000)
afterAll(async()=>{await db?.close()})

describe('Core PostgreSQL tenant isolation (embedded PGlite test database)',()=>{
 it('returns no tenant rows if session context is absent',async()=>{
  await db.exec('BEGIN; SET LOCAL ROLE operations_runtime_test')
  try{expect((await db.query('SELECT id FROM operations_core.organization')).rows).toEqual([])}finally{await db.exec('ROLLBACK')}
 })
 it('returns only the active tenant from every scoped relation',async()=>{
  const a=await asTenant(tenantA,async()=>({
    orgs:(await db.query('SELECT id FROM operations_core.organization')).rows,
    sites:(await db.query('SELECT id FROM operations_core.site')).rows,
    memberships:(await db.query('SELECT id FROM operations_core.membership')).rows,
  }))
  expect(a).toEqual({orgs:[{id:tenantA}],sites:[{id:'site-a'}],memberships:[{id:'m-a'}]})
 })
 it('does not leak tenant context into the next transaction',async()=>{
  await asTenant(tenantB,()=>db.query('SELECT id FROM operations_core.site'))
  await db.exec('BEGIN; SET LOCAL ROLE operations_runtime_test')
  try{expect((await db.query('SELECT id FROM operations_core.site')).rows).toEqual([])}finally{await db.exec('ROLLBACK')}
 })
 it('rejects reading and updating another tenant resource',async()=>{
  await asTenant(tenantA,async()=>{
   expect((await db.query('SELECT id FROM operations_core.site WHERE id=$1',['site-b'])).rows).toEqual([])
   expect((await db.query('UPDATE operations_core.site SET name=$1 WHERE id=$2 RETURNING id',['forbidden','site-b'])).rows).toEqual([])
  })
 })
 it('rejects inserting a cross-tenant resource via RLS',async()=>{
  await expect(asTenant(tenantA,()=>db.query('INSERT INTO operations_core.site(organization_id,id,name) VALUES($1,$2,$3)',[tenantB,'new-b','forbidden']))).rejects.toThrow()
 })
 it('composite FK rejects site assignments referring to another tenant',async()=>{
  await expect(asTenant(tenantA,()=>db.query('INSERT INTO operations_core.membership_site(organization_id,membership_id,site_id) VALUES($1,$2,$3)',[tenantA,'m-a','site-b']))).rejects.toThrow()
  await asTenant(tenantA,()=>db.query('INSERT INTO operations_core.membership_site(organization_id,membership_id,site_id) VALUES($1,$2,$3)',[tenantA,'m-a','site-a']))
  expect((await asTenant(tenantA,()=>db.query('SELECT site_id FROM operations_core.membership_site'))).rows).toEqual([{site_id:'site-a'}])
 })
 it('rejects indefinite support access',async()=>{
  await expect(asTenant(tenantA,()=>db.query('INSERT INTO operations_core.membership(organization_id,id,subject,role) VALUES($1,$2,$3,$4)',[tenantA,'support-m','support-test','support']))).rejects.toThrow()
 })
 it('allows append-only minimal audit within tenant and denies editing',async()=>{
  await asTenant(tenantA,()=>db.query(`INSERT INTO operations_core.audit_event(organization_id,id,actor_subject,action,resource_type,resource_id,outcome,occurred_at,correlation_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[tenantA,'event-a','person-a','attendance:self','site','site-a','allowed','2026-12-23T12:00:00Z','c1']))
  expect((await asTenant(tenantB,()=>db.query('SELECT id FROM operations_core.audit_event'))).rows).toEqual([])
  expect((await asTenant(tenantA,()=>db.query('SELECT id FROM operations_core.audit_event'))).rows).toEqual([{id:'event-a'}])
  await expect(asTenant(tenantA,()=>db.query("UPDATE operations_core.audit_event SET outcome='denied' WHERE id='event-a'"))).rejects.toThrow()
  await expect(asTenant(tenantA,()=>db.query("DELETE FROM operations_core.audit_event WHERE id='event-a'"))).rejects.toThrow()
 })
})
