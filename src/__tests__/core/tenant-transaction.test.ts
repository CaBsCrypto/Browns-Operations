// @vitest-environment node
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, afterAll, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { withTenantTransaction, type SqlExecutor, type TenantPool } from '../../lib/server/tenant-transaction'
import type { VerifiedSession } from '../../lib/server/session-context'

const now=()=>new Date('2026-12-23T06:00:00Z')
const session=(tenant='a'): VerifiedSession=>({subject:'test-user',activeOrganizationId:tenant,expiresAt:'2026-12-23T10:00:00Z',revoked:false})
let db:PGlite
let release:ReturnType<typeof vi.fn<(discard:boolean)=>Promise<void>>>
let pool:TenantPool
beforeAll(async()=>{
  db=new PGlite()
  await db.exec(readFileSync('db/migrations/001_core.sql','utf8'))
  await db.exec(`CREATE ROLE runtime_tx NOLOGIN NOSUPERUSER NOBYPASSRLS;
    GRANT USAGE ON SCHEMA operations_core TO runtime_tx;
    GRANT SELECT,INSERT,UPDATE ON operations_core.organization,operations_core.site TO runtime_tx;
    INSERT INTO operations_core.organization(id,name) VALUES('a','Example A'),('b','Example B');
    INSERT INTO operations_core.site(organization_id,id,name) VALUES('a','sa','Site A'),('b','sb','Site B');
    SET ROLE runtime_tx;`)
  release=vi.fn(async(_discard:boolean)=>{})
  pool={connect:async()=>({query:<T>(sql:string,params?:readonly unknown[])=>db.query<T>(sql,params?[...params]:undefined),release})}
},30000)
afterAll(async()=>{await db?.close()})
const sites=(sql:SqlExecutor)=>sql.query('SELECT id FROM operations_core.site ORDER BY id')
describe('transaction boundary with actual embedded PostgreSQL RLS',()=>{
  it('scopes A then B on the same connection without leaking afterward',async()=>{
    expect((await withTenantTransaction(pool,session('a'),sites,now)).rows).toEqual([{id:'sa'}])
    expect((await withTenantTransaction(pool,session('b'),sites,now)).rows).toEqual([{id:'sb'}])
    expect((await db.query('SELECT id FROM operations_core.site')).rows).toEqual([])
    expect(release).toHaveBeenLastCalledWith(false)
  })
  it('denies another tenant on select and insert',async()=>{
    await expect(withTenantTransaction(pool,session('a'),async sql=>{
      expect((await sql.query("SELECT id FROM operations_core.site WHERE id=$1",['sb'])).rows).toEqual([])
      return sql.query("INSERT INTO operations_core.site(organization_id,id,name) VALUES($1,$2,$3)",['b','no','Rejected'])
    },now)).rejects.toThrow()
    expect((await withTenantTransaction(pool,session('b'),sites,now)).rows).toEqual([{id:'sb'}])
  })
  it('rolls back domain failure without leaving partial rows or context',async()=>{
    await expect(withTenantTransaction(pool,session(),async sql=>{
      await sql.query("INSERT INTO operations_core.site(organization_id,id,name) VALUES($1,$2,$3)",['a','rollback','Rollback'])
      throw new Error('domain failure')
    },now)).rejects.toThrow('domain failure')
    expect((await withTenantTransaction(pool,session(),sites,now)).rows).toEqual([{id:'sa'}])
    expect((await db.query('SELECT id FROM operations_core.site')).rows).toEqual([])
  })
  it('rejects escaped transaction executor use',async()=>{
    let escaped:SqlExecutor|undefined
    await withTenantTransaction(pool,session(),async sql=>{escaped=sql},now)
    await expect(escaped!.query('SELECT 1')).rejects.toThrow('TRANSACTION_CLOSED')
  })
  it('rejects an expired or revoked session before checkout',async()=>{
    const connect=vi.fn(pool.connect)
    for(const invalid of [{...session(),revoked:true},{...session(),expiresAt:now().toISOString()}]){
      await expect(withTenantTransaction({connect},invalid,sites,now)).rejects.toThrow('INVALID_SESSION')
    }
    expect(connect).not.toHaveBeenCalled()
  })
  it('forces read committed regardless of the connection default',async()=>{
    await db.query("SET default_transaction_isolation = 'repeatable read'")
    try{
      const r=await withTenantTransaction(pool,session(),sql=>sql.query("SHOW transaction_isolation"),now)
      expect(r.rows).toEqual([{transaction_isolation:'read committed'}])
    }finally{await db.query("RESET default_transaction_isolation")}
  })
  it('rejects definer-owned view introduced in operations schema',async()=>{
    await db.exec('RESET ROLE; CREATE VIEW operations_core.unsafe_view AS SELECT id FROM operations_core.site; SET ROLE runtime_tx;')
    try{
      await expect(withTenantTransaction(pool,session(),sites,now)).rejects.toThrow('UNSAFE_CONNECTION')
      expect(release).toHaveBeenLastCalledWith(true)
    }finally{await db.exec('RESET ROLE; DROP VIEW operations_core.unsafe_view; SET ROLE runtime_tx;')}
  })
  it('rejects runtime role with schema creation rights',async()=>{
    await db.exec('RESET ROLE; GRANT CREATE ON SCHEMA operations_core TO runtime_tx; SET ROLE runtime_tx;')
    try{await expect(withTenantTransaction(pool,session(),sites,now)).rejects.toThrow('UNSAFE_CONNECTION')}
    finally{await db.exec('RESET ROLE; REVOKE CREATE ON SCHEMA operations_core FROM runtime_tx; SET ROLE runtime_tx;')}
  })
  it('rejects nonowner runtime with TRUNCATE privilege before any cross-tenant audit erasure',async()=>{
    await db.exec(`RESET ROLE;
      INSERT INTO operations_core.audit_event(organization_id,id,actor_subject,action,resource_type,resource_id,outcome,occurred_at,correlation_id)
      VALUES('a','audit-a','test-a','qa','qa','a','allowed',now(),'ca'),('b','audit-b','test-b','qa','qa','b','allowed',now(),'cb');
      GRANT TRUNCATE ON operations_core.audit_event TO runtime_tx; SET ROLE runtime_tx;`)
    const run=vi.fn(async(sql:SqlExecutor)=>sql.query('TRUNCATE operations_core.audit_event'))
    try{
      await expect(withTenantTransaction(pool,session(),run,now)).rejects.toThrow('UNSAFE_CONNECTION')
      expect(run).not.toHaveBeenCalled()
      expect(release).toHaveBeenLastCalledWith(true)
    }finally{await db.exec('RESET ROLE; REVOKE TRUNCATE ON operations_core.audit_event FROM runtime_tx;')}
    try{
      expect((await db.query('SELECT id FROM operations_core.audit_event ORDER BY id')).rows).toEqual([{id:'audit-a'},{id:'audit-b'}])
    }finally{await db.exec('SET ROLE runtime_tx;')}
  })
  it('rejects TRUNCATE granted on a partition under forced row security',async()=>{
    await db.exec(`RESET ROLE;
      CREATE TABLE operations_core.qa_partition (organization_id text) PARTITION BY LIST (organization_id);
      CREATE TABLE operations_core.qa_partition_a PARTITION OF operations_core.qa_partition FOR VALUES IN ('a');
      ALTER TABLE operations_core.qa_partition ENABLE ROW LEVEL SECURITY;
      ALTER TABLE operations_core.qa_partition FORCE ROW LEVEL SECURITY;
      ALTER TABLE operations_core.qa_partition_a ENABLE ROW LEVEL SECURITY;
      ALTER TABLE operations_core.qa_partition_a FORCE ROW LEVEL SECURITY;
      GRANT TRUNCATE ON operations_core.qa_partition_a TO runtime_tx; SET ROLE runtime_tx;`)
    try{
      await expect(withTenantTransaction(pool,session(),sites,now)).rejects.toThrow('UNSAFE_CONNECTION')
    }finally{await db.exec('RESET ROLE; DROP TABLE operations_core.qa_partition; SET ROLE runtime_tx;')}
  })
  it('rejects an elevated role, and attempts no domain query',async()=>{
    const run=vi.fn(sites)
    await db.exec('RESET ROLE')
    try{
      await expect(withTenantTransaction(pool,session(),run,now)).rejects.toThrow('UNSAFE_CONNECTION')
      expect(run).not.toHaveBeenCalled()
      expect(release).toHaveBeenLastCalledWith(true)
    }finally{await db.exec('SET ROLE runtime_tx')}
  })
  it('quarantines a connection with stale session-level tenant',async()=>{
    await db.query("SELECT set_config('browns.organization_id','b',false)")
    try{
      await expect(withTenantTransaction(pool,session(),sites,now)).rejects.toThrow('UNSAFE_CONNECTION')
      expect(release).toHaveBeenLastCalledWith(true)
    }finally{await db.query("SELECT set_config('browns.organization_id','',false)")}
  })
  it('rolls back if session expires mid-work',async()=>{
    const clock=vi.fn().mockReturnValueOnce(now()).mockReturnValueOnce(new Date(session().expiresAt))
    await expect(withTenantTransaction(pool,session(),async sql=>{
      await sql.query("INSERT INTO operations_core.site(organization_id,id,name) VALUES('a','stale','Stale')")
    },clock)).rejects.toThrow('INVALID_SESSION')
    expect((await withTenantTransaction(pool,session(),sites,now)).rows).toEqual([{id:'sa'}])
  })
})
describe('pool failure handling (synthetic driver)',()=>{
  function broken(bad:string){
    const release=vi.fn(async(_:boolean)=>{})
    const query=vi.fn(async(sql:string)=>{
      if(sql===bad)throw new Error('driver error')
      if(sql.includes('current_setting'))return {rows:[{tenant:null}]}
      if(sql.includes('pg_roles'))return {rows:[{unsafe:false}]}
      return {rows:[]}
    })
    return {pool:{connect:async()=>({query:query as SqlExecutor['query'],release})},query,release}
  }
  it('discards on rollback failure',async()=>{
    const f=broken('ROLLBACK')
    await expect(withTenantTransaction(f.pool,session(),async()=>{throw new Error('domain error')},now)).rejects.toThrow('ROLLBACK_FAILED')
    expect(f.release).toHaveBeenCalledWith(true)
  })
  it('treats COMMIT acknowledgement failure as unknown and discards',async()=>{
    const f=broken('COMMIT')
    await expect(withTenantTransaction(f.pool,session(),async()=>42,now)).rejects.toThrow('COMMIT_UNKNOWN')
    expect(f.release).toHaveBeenCalledWith(true)
  })
  it('discards if transaction cannot begin',async()=>{
    const f=broken('BEGIN ISOLATION LEVEL READ COMMITTED')
    await expect(withTenantTransaction(f.pool,session(),async()=>42,now)).rejects.toThrow('driver error')
    expect(f.release).toHaveBeenCalledWith(true)
  })
})
