# Disposable native QA (local run; GitHub Actions not activated)
No production deployment, recurring workflow, customer data, real provider or additional Vercel usage. GitHub documents free standard hosted runners for public repos: https://docs.github.com/en/actions/concepts/billing-and-usage . PostgreSQL disposable container documentation: https://docs.github.com/en/actions/tutorials/use-containerized-services/create-postgresql-service-containers .

The CI example is not in .github/workflows and has only manual workflow_dispatch. Before enabling: verify Actions settings and organization policies, standard free hosted runner and public repo visibility, no deployment integration on branch, authorize only a single bounded execution. Neither cloud GitHub settings nor CLI authenticated access was available during preparation; no run was started. Pin trusted actions to reviewed commit SHAs before activation. The temporary postgres password in the template is exclusively for the disposable local service and never a live credential.

Native harness reuses actual logistics-flow-e2e rather than creating a second fake domain implementation. It will only connect to an explicitly opted-in localhost ephemeral DB named browns_native_qa at port 5432. It refuses a preexisting operations schema or commercial_qa role and never drops an existing database. Applies all migrations, creates a non-superuser, non-bypass role with random local password, and uses a restricted pool of four. For both competing reservation rounds, two independent PostgreSQL backend PIDs must arrive at the position-guard query before proceeding; one succeeds and one conflicts; after first release repeat reversed submission order. Existing integrated tests check forced audit rollback, partial delivery/returns, tenant isolation, exact availability and KPIs. No native backup/restore claim: embedded recovery test is skipped only in explicit native mode. The ordinary default suite remains embedded and unaffected.

Run in approved fresh disposable QA environment:
1. Prepare PostgreSQL 16 localhost-only with database browns_native_qa and disposable administrator credential. Never point to existing or remote database.
2. Install locked app dependencies and a separate temporary pg driver; no lockfile or production dependency changes.
3. Set BROWNS_NATIVE_QA=1, BROWNS_NATIVE_QA_URL and BROWNS_NATIVE_QA_DRIVER; run the single logistics flow suite. Collect actual server version, pass/fail and two-PID evidence. The helper does not print credentials.
4. Run browser QA against the built localhost app with `node scripts/browser-qa.mjs --after --owned-server` and the verified Chromium executable; it owns its server for actual disconnect/reconnect. Validate viewport, keyboard, offline and cache-only-fallback. Browser failure or advisory scan failure is a failed/pending gate, not success.
5. Record run link, SHA, tests and limitations; no automatic approval or deploy. Even if all pass, physical devices, live identity, independent security review, client and official attendance gates remain.

23 Dec 2026: Native PostgreSQL 16.16 executed successfully in an isolated local disposable instance on clean c2bb5f5 (2 passed, 1 embedded-only skip; two PIDs in both contention rounds; server stopped). GitHub Actions template remains inert. See docs/EXECUTION.md for evidence. Headless Chromium checks now pass on the updated revision; physical install/performance gate remains open. See docs/UX-QA.md.

### Explicit local management dashboard QA
Only on a development machine with dependencies installed, run
`BROWNS_LOCAL_MANAGEMENT_QA=1 npm run dev -- --hostname 127.0.0.1 --port 4484`
and open `http://127.0.0.1:4484/management`. Select **Consultar backend QA local**.
The request uses the real authorized aggregate handler and all migrations, with
a fresh in-memory PGlite database, two fictional organizations and two people
in site A. Site B is inaccessible. A fictional lead, inventory adjustment and unmatched cash receipt seed the aggregate; no orders or shipments are created. This is a query integration, not a replay of production transactions. The button
is hidden without opt-in; production route returns 503 even with the variable
set. Do not bind this dev server to another interface or proxy it publicly.
No real provider, native database, or persistent identity data is involved.

### Local CRM workflow
Run `BROWNS_LOCAL_CRM_QA=1 npm run dev -- --hostname 127.0.0.1 --port 4486`,
then open `http://127.0.0.1:4486/crm`. Create a fictional opportunity,
filter by title, move its stage, view its actual domain history, and reload SQL.
The runtime uses an embedded process-local database and a fixed synthetic sales
identity. It supports at most 200 requests before requiring a server restart;
all data is lost on restart (or dev-runtime reload). The local origin is
validated before forwarding to the unchanged HTTPS-only domain handler.
Production and non-opt-in requests are denied; never proxy or expose this
dev server outside loopback. No customer/personal data, real identity,
external DB or actual commercial actions. The shared management dashboard reads the same disposable fixture; the standalone management opt-in continues to use a separate seeded fixture.

### Native cold restoration (local disposable only)
Use reviewed PostgreSQL 16 binaries (including initdb/pg_ctl/postgres), a separate test-only pg driver, locked application dependencies, an unprivileged local disposable test machine, and free loopback port 5432. Run `BROWNS_NATIVE_RECOVERY=1 BROWNS_RECOVERY_POSTGRES_BIN=/reviewed/pg16/bin BROWNS_NATIVE_QA_DRIVER=/temporary/pg-driver bash qa/native-cold-recovery.sh`. Wrapper generates unique temporary directories and random credentials; stops only owned clusters and removes its own temporary data after verified shutdown. Do not point this at an actual customer database. It verifies a full cold physical data directory copy into a distinct restored cluster; no hot/PITR or managed-provider backup guarantee. The optional test is skipped by default. See docs/EXECUTION.md for observed PostgreSQL 16.16 results.

### Local totem attendance workflow
Run `BROWNS_LOCAL_TOTEM_QA=1 npm run dev -- --hostname 127.0.0.1 --port 4488`
and open `http://127.0.0.1:4488/totem`. Select a fixed fictional profile
and verify the demo selection: this queries history but does not register a
mark. Confirm entrance, break start/end and exit explicitly; verify again to
read the stored events. Terminal alternative-code verification and attendance
history/receipt handlers run against a real embedded SQL fixture (the codes
are universal, publicly displayed demo values, not authentication). For an
ambiguous response the pending key stays in browser-tab memory; choose receipt
recovery or retry that same key. A reload clears pending UI state; restart of
the dev server clears all fixture data. At most 200 requests per server
instance; no actual biometrics, customer data, device authentication, official
attendance, offline sync or external DB. Production stays disabled even when
the variable is set. Do not bind or proxy this server outside loopback.
The standalone totem opt-in remains independent; the shared CRM flag takes precedence and uses the unified fixture.

### CRM quote → order (same CRM local SQL fixture)
Use the existing local CRM opt-in. Create a fictitious lead, move it to
Calificado and Propuesta, then open its Cotizaciones panel. Create a
one-line quote with canonical minor units (CLP pesos or USD cents), change
quantity or unit price to create an immutable revision, and inspect older
versions. Only latest valid revisions on proposal/negotiation may be explicitly
accepted via the checkbox, creating exactly one synthetic order and setting
the opportunity to won. The order is reread through the existing work handler;
a stable acceptance reference allows exact replay, not duplicate orders.
No external offer, customer acceptance, signature, invoice or payment.
The UI edits one line only; other quote versions can be read/accepted.
Orders are read-only in this fixture. Gerencia reads these records with the shared CRM opt-in enabled; totem uses the same database.

### Inventory and logistics on the shared CRM QA fixture
Use the existing local CRM opt-in and browse `/inventory` on the same
loopback dev server. Create an accepted fictional CRM order first.
The fixed fictional product (pieces), warehouse and location start at zero.
Create a one-line purchase, receive it, reserve against that accepted order,
prepare and release a shipment through the fixed synthetic warehouse actor,
dispatch through the fixed assigned operator, record delivered/missing
quantities, and return restockable pieces with reconciliation. Each mutation
requires the explicit QA checkbox; readbacks use existing domain handlers.
The UI limits itself to one reservation per accepted order/item, one shipment
per reservation, and one return reference per delivery event; the domain
supports more and retains its own validation. Repeated reference operations
remain idempotent or conflict; after an ambiguous response reload SQL before
retrying. No real procurement, shipping, external evidence, provider or data.
CRM, inventory/logistics, finance, shared Gerencia and shared totem share process memory and reset together. Role selectors are server-fixed per local route.
No public mutation endpoint: production remains fail-closed even with flag.

### Finanzas on the shared CRM QA fixture

Start explicitly on loopback with `BROWNS_LOCAL_CRM_QA=1 npm run dev -- --hostname 127.0.0.1`, then open `/finance`. Create and accept a fictional quote in `/crm` first. The same disposable migrated in-process SQL database supplies the accepted order, receivable, payable, payment-event ledger, independent manual cash movements, reconciliation and currency report. Each UI mutation requires its own explicit confirmation; finance and manager are distinct fixed synthetic identities, not actual logins. Enter synthetic amounts only; CLP is integer pesos, USD has two decimals. No transfer, tax document, invoice issuance, bank verification or real financial reporting is provided. Cash must be recorded independently of settlement; report groups currencies, uses today's UTC civil date and displays canonical minor units. Corrections/reversals remain backend-only. CRM, inventory, finance, shared Gerencia and shared tótem reset together on process restart. The local API remains disabled outside explicit development mode and rejects forwarded non-loopback and cross-origin mutations.

### Shared Gerencia (CRM, inventory, finance)

With only `BROWNS_LOCAL_CRM_QA=1` and the development server bound to `127.0.0.1`, visit `/management` and select the shared SQL refresh. It calls the exact same route instance and fixture as CRM, inventory, logistics, finance and shared tótem. KPI, current alert counts and approval queue/history use the existing management handlers with a fixed manager identity; these three resources reject mutations (405). Finance decisions still occur only via the original finance approval handler. The report uses the current UTC civil day; other counts reflect current state. The shared fixture seeds two fictional employees and no marks or transactions. Mark attendance through shared tótem and refresh Gerencia to see UTC-day aggregate counts (no personal details). The earlier standalone management opt-in still uses its own seeded database when the shared flag is not enabled. No real identity, persistence, production connection, or external data.

### Unified shared tótem

Use only `BROWNS_LOCAL_CRM_QA=1 npm run dev -- --hostname 127.0.0.1` and open `/totem`. This takes precedence over standalone tótem if both flags are set. The existing code-only fictional terminal adapter uses the shared process DB through the same CRM route; selection and verification read history, only confirmed actions write immutable attendance events. Recover a receipt with the same key; a conflicting or invalid transition is rejected. On `/management`, refresh to read the actual UTC reception-day buckets for the two seeded fictional profiles. No real authentication, facial recognition, hardware integration, payroll or official attendance. The 200-request cap applies to all shared modules combined; restart clears the fixture. Standalone `BROWNS_LOCAL_TOTEM_QA` without shared flag still uses its independent fixture.
