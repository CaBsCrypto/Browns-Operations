# Core v0.2

Foundation for organizations, sites, memberships, scoped roles and append-only audit. No live auth or production database yet.

- `src/lib/core/authorization.ts`: deny-by-default server authorization, independent of module visibility; verified session, current membership, tenant, site assignments, expiry and subject constraints.
- `db/migrations/001_core.sql`: PostgreSQL tables with composite tenant foreign keys, enforced row policies and audit insert/select policies.
- `src/lib/core/audit.ts`: fixed audit fields; no request payloads, secrets, facial data or financial amounts.
- `src/__tests__/core`: pure policy and actual embedded PostgreSQL (PGlite) tests with two entirely fictional tenants and a restricted runtime role.
- Roles: owner/admin administer the organization; HR, security, sales, operations, warehouse and finance have distinct grants; managers see scoped aggregates; employee self-attendance; support requires an expiry. The matrix is provisional pending client review.

## Server integration boundary

The server must verify a session, look up active membership for its subject in an authorized organization, and validate its site from persistent storage on each protected request. Do not build authorization from client-provided role/company fields. Establish tenant context using parameterized transaction-local set_config and a non-owner, non-SUPERUSER, non-BYPASSRLS application role. RLS protects the boundary between companies; action- and site-level enforcement is the service contract, not a substitute for endpoint checks. No HTTP routes implementing real identity are exposed. Tests are isolated; a managed/native PostgreSQL deployment and identity provider remain to be selected and verified. Migration runs only in local test database.

Audit grants are SELECT/INSERT only, and no update/delete policy is defined. Do not grant raw database access to end users. Authentication, membership bootstrap, database credentials, retention/recovery, security review and actual deployment are separate work.

References: PostgreSQL [row security](https://www.postgresql.org/docs/current/ddl-rowsecurity.html), [CREATE POLICY](https://www.postgresql.org/docs/current/sql-createpolicy.html), [PGlite](https://pglite.dev/docs/).
