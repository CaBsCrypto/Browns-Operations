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

## BO-01: verified session boundary

`src/lib/server/session-context.ts` supplies the route-facing authorization contract. A trusted server authority resolves an already verified session and its active organization; the action comes from route code. The repository fetches current organization, membership and site without trusting request-supplied actors, roles or tenants. Invalid, expired or revoked sessions are denied before DB access. A tenant selector mismatch is denied without looking up the requested tenant. Provider and repository failures fail closed with generic status; no raw errors are returned. Session expiry is rechecked after reads. The new tests use synthetic verified-session and repository adapters plus forged HTTP requests; they prove the boundary contract, **not actual provider verification**, actual DB integration or production authentication. BO-02 implements the credential adapter, BO-03 the transaction boundary, BO-04 protected API routes. Route code must load and check the target resource within its tenant transaction and never reuse this result across requests.

## BO-02: credential adapter (isolated QA)

`src/lib/server/opaque-session-authority.ts` implements the BO-01 authority for an opaque 32-byte base64url credential received exclusively through the fixed host-only session cookie. Only its SHA-256 digest is queried in the trusted session store; reject malformed or duplicated cookies, missing/mismatched records, invalid identities, revocation and expiration. Read fresh state on each request; no secrets returned. The provider still needs to be selected and integrated: authenticated session issuance, cryptographically random generation, rotation, expiry, MFA as applicable, CSRF/origin controls, Secure/HttpOnly/SameSite/Path=/ with no Domain cookie attribute, rate limits and server-side persistence must be verified before production. This is not a login implementation; the store used in tests is synthetic.

## BO-03: PostgreSQL unit of work

`src/lib/server/tenant-transaction.ts` leases a single connection, validates that session and role are suitable, uses a parameterized transaction-local tenant setting, and commits or rolls back. Dirty or privileged connections are quarantined. Rollback failure and ambiguous COMMIT acknowledgment discard the connection; callers must recover via idempotency rather than blindly retrying mutations. The executor cannot be reused outside its transaction. The tenant must originate exclusively from a verified server session; route code must check membership/resource/action in the same transaction (BO-04). The interface assumes an exclusively leased idle connection and trusted parameterized domain SQL; no raw user SQL. PGlite verifies real embedded PostgreSQL isolation for two synthetic tenants, rollback and reuse; mock failure paths test driver handling. Actual deployed PostgreSQL pool and role provisioning remain to be validated.

## BO-04: protected API contract

`src/lib/server/core-api.ts` composes verified-session lookup, one tenant transaction, organization/membership/site resolution from SQL and the existing authorization policy before invoking server-authored operations. The context lookup returns a minimal scoped payload; nonexistent/forbidden/other-tenant site IDs return identical 404 responses. JSON input is size-bounded and content-type checked; handlers must additionally validate allowed fields and implement same-origin/CSRF protection for mutations. The exposed `GET /api/core/context` remains 503/no-store until real dependencies are configured; never install a fake provider in production. Tests exercise the Request→handler→actual embedded PostgreSQL→Response journey using a synthetic identity authority and verify the public route's fail-closed behavior. Real provider/pool integration, CSRF controls, and actual user/device validation remain release gates.

## BO-05: organization administration

`src/lib/server/organization-admin.ts` offers bounded organization read/name-change, site creation/edit, and separate initial organization provisioning handlers. Existing-tenant mutations require current org-wide authorization, same-origin requests, exact input keys and validated names/timezone; all changes append audit in the same transaction. New organization creation is not an existing tenant privilege: a trusted independent provisioning authority must authorize the preassigned tenant and subject from verified session state. Initial organization, owner, site and audit are atomic; attempts to recreate an existing tenant conflict instead of escalating. QA uses synthetic identity/provisioning adapters and real embedded PostgreSQL. No live endpoint is wired for onboarding or editing; real provider, provisioning authorization, CSRF/credential deployment validation and live DB pool remain required. Management listing currently capped at 100 sites, future pagination/UX separate.

## BO-06: member invitations, role changes and revocation

`002_member_invitation.sql` adds tenant-scoped internal pending invitations, without email or raw credential data. `membership-admin.ts` restricts management to current org-wide owner/admin roles, prohibits self-changes and owner grants/changes, prevents admins granting or altering admins, validates assigned active sites, requires expiry for support, and resolves the invitee through a trusted provider directory. Invitations create an inactive member; acceptance requires a separately verified session bound to the intended subject and organization. Revoked/expired/replayed invitations fail closed. Changes and revocations are audited transactionally. Revocation is enforced through fresh membership checks even with a valid session; actual identity-provider global session revocation remains distinct. No email or external invitations were sent. Tests use synthetic directory/session adapters and embedded PostgreSQL; real identity issuance, provisioning and live API wiring remain pending.

## BO-07: filtered audit history

`audit-reader.ts` provides an org-wide owner/admin history contract with keyset pagination, fixed metadata and optional action, outcome, resource and UTC date filters. Stable time/ID order and microsecond-precise cursor avoid dropping records at tied timestamps; migration 003 adds a matching tenant/time/ID index. The query cannot select another tenant, no arbitrary metadata is returned, the live API stays unconfigured, and runtime still has only SELECT/INSERT audit permissions. QA covers page continuity, time ranges, filters, isolation, role denial, malformed input and immutability on embedded PostgreSQL. Actual workload index performance and production retention/access review remain unverified.

## BO-08: platform QA gate (partial; release blocked)

The isolated recovery test creates a synthetic PostgreSQL data-directory archive, restores it into a separate PGlite instance, and verifies original data, tenant policies, audit immutability and the credential-adapter→protected handler→restored DB flow with a synthetic session store. This is not an operational backup/restore guarantee.

**Gate still open:** select and validate a contracted identity provider and actual session issuance/revocation/MFA, provision isolated native/managed PostgreSQL and least-privilege application credentials, verify live migration/restore and cross-tenant negative tests, verify route wiring/CSRF/cookie settings and independent security review. No real customer/biometric data, charges, deploys or official labor use. Continue independent module development (BO-09 onward) using synthetic fixtures; do not present the full Core release gate as passed.
