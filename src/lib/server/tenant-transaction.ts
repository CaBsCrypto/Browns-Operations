import type { VerifiedSession } from './session-context'

export type SqlResult<T> = { rows: T[] }
export interface SqlExecutor {
  query<T>(text: string, params?: readonly unknown[]): Promise<SqlResult<T>>
}
export interface PoolConnection extends SqlExecutor {
  // discard=true means poison/close, never return this connection to pool.
  release(discard: boolean): Promise<void>
}
export interface TenantPool { connect(): Promise<PoolConnection> }

export class TenantTransactionError extends Error {
  constructor(readonly code: 'INVALID_SESSION'|'AUTHORIZATION_EXPIRED'|'UNSAFE_CONNECTION'|'TRANSACTION_CLOSED'|'COMMIT_UNKNOWN'|'ROLLBACK_FAILED') {
    super(code)
    this.name = 'TenantTransactionError'
  }
}

// Runtime role must be below the migrations owner and unable to bypass RLS.
// This is a defense-in-depth check, not a replacement for DB role provisioning.
const roleCheck = `SELECT r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR has_schema_privilege(current_user,'operations_core','CREATE') OR
  EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='operations_core' AND c.relkind IN ('r','p')
    AND (pg_has_role(current_user,c.relowner,'MEMBER') OR has_table_privilege(current_user,c.oid,'TRUNCATE') OR NOT c.relrowsecurity OR NOT c.relforcerowsecurity))
  OR EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='operations_core' AND c.relkind IN ('v','m')
    AND (c.relkind='m' OR pg_has_role(current_user,c.relowner,'MEMBER') OR NOT coalesce(c.reloptions @> ARRAY['security_invoker=true'],false)))
  AS unsafe
  FROM pg_roles r WHERE r.rolname=current_user`

// Accepts only a session produced by SessionAuthority on the server. Request
// headers/JSON/route org IDs must NEVER construct this argument. Callback SQL
// is server-authored, parameterized domain SQL; never pass user-provided SQL.
// BO-04 wires authorization and target lookup into this same unit of work.
export async function withTenantTransaction<T>(
  pool: TenantPool,
  session: VerifiedSession,
  // The trusted handler can narrow the commit deadline to the membership expiry.
  run: (sql: SqlExecutor, constrainAuthorizationDeadline: (expiresAt:string) => void) => Promise<T>,
  clock: () => Date = () => new Date(),
): Promise<T> {
  const expires = Date.parse(session.expiresAt)
  const now = clock().getTime()
  const tenant = session.activeOrganizationId
  if (typeof tenant !== 'string' || !tenant.trim() ||
      typeof session.subject !== 'string' || !session.subject.trim() ||
      session.revoked !== false || !Number.isFinite(expires) ||
      !Number.isFinite(now) || expires <= now) throw new TenantTransactionError('INVALID_SESSION')
  const connection = await pool.connect()
  let began = false
  let active = false
  let committing = false
  let discard = false
  try {
    // A preexisting tenant is a dirty pool connection; quarantine it rather
    // than silently relying on SET LOCAL restoring an unsafe prior value.
    const prior = await connection.query<{tenant:string|null}>("SELECT current_setting('browns.organization_id',true) AS tenant")
    if (prior.rows.length !== 1 || prior.rows[0].tenant) {
      discard = true
      throw new TenantTransactionError('UNSAFE_CONNECTION')
    }
    // Explicit snapshot semantics: after a row-lock wait subsequent reads must see
    // committed reservations, receipts and settlements, not a stale pool default.
    await connection.query('BEGIN ISOLATION LEVEL READ COMMITTED')
    began = true
    const roles = await connection.query<{unsafe:boolean}>(roleCheck)
    if (roles.rows.length !== 1 || roles.rows[0].unsafe !== false) {
      discard = true
      throw new TenantTransactionError('UNSAFE_CONNECTION')
    }
    await connection.query("SELECT set_config('browns.organization_id',$1,true)",[tenant])
    active = true
    const executor: SqlExecutor = {
      query: async <R>(query: string, params?: readonly unknown[]) => {
        if (!active) throw new TenantTransactionError('TRANSACTION_CLOSED')
        return connection.query<R>(query,params)
      },
    }
    let authorizationDeadline = Infinity
    const result = await run(executor,expiresAt=>{
      if (!active) throw new TenantTransactionError('TRANSACTION_CLOSED')
      const deadline=Date.parse(expiresAt)
      if (!Number.isFinite(deadline)) throw new TenantTransactionError('AUTHORIZATION_EXPIRED')
      authorizationDeadline=Math.min(authorizationDeadline,deadline)
    })
    active = false
    // Do not commit work for a session that expired during the operation.
    const finished = clock().getTime()
    if (!Number.isFinite(finished) || expires <= finished) throw new TenantTransactionError('INVALID_SESSION')
    if (authorizationDeadline <= finished) throw new TenantTransactionError('AUTHORIZATION_EXPIRED')
    committing = true
    await connection.query('COMMIT')
    committing = false
    began = false
    return result
  } catch (error) {
    active = false
    if (committing) {
      // Delivery of a failed COMMIT acknowledgement is ambiguous. A caller
      // must recover by idempotency key, not blindly retry mutations.
      discard = true
      try { await connection.query('ROLLBACK') } catch { /* discarded */ }
      throw new TenantTransactionError('COMMIT_UNKNOWN')
    }
    if (began) {
      try { await connection.query('ROLLBACK') }
      catch { discard = true; throw new TenantTransactionError('ROLLBACK_FAILED') }
    } else { discard = true }
    throw error
  } finally {
    active = false
    await connection.release(discard)
  }
}
