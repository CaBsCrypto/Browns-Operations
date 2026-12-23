# Execution log

Baseline: Core v0.2, commit e49e8436272a0f486dd37d3cd0ab16e4b104924c. 50 tests passed, including embedded PostgreSQL; server authentication and isolated live QA DB not verified. No production release.

## Status of the 50 next steps

Source: [SCRUM-BACKLOG.md](SCRUM-BACKLOG.md). Default state: Planned; a step is not completed by merely scheduling it. For each accepted step record scope, test results, evidence category, commit SHA, limitations, and next action.

| ID | Status | Evidence / blocker |
|---|---|---|
| BO-01 | Done (contract QA) | 1761718; 18 new, 68 total tests; synthetic adapters |
| BO-02 | Done (adapter QA) | ca986cd; 19 new, 87 total tests; actual provider pending |
| BO-03 | Done (isolated QA) | c4096f4; 11 new, 98 total tests |
| BO-04 | Done (isolated QA) | f2d7bbf; 13 new, 111 total tests |
| BO-05 | Done (isolated QA) | 9bbdd03; 8 new, 119 total tests |
| BO-06 | Done (isolated QA) | 4d149cd; 6 new, 125 total tests |
| BO-07 | Done (isolated QA) | 34fe2e7; 6 new, 131 total tests |
| BO-08 | Partial (external release gate blocked) | be7804a; 3 new, 134 total tests |
| BO-09 | Done (isolated QA) | fcb88a0; 5 new, 139 total tests |
| BO-10 | Done (isolated QA) | 833ac81; 6 new, 145 total tests |
| BO-11 | Done (isolated QA) | fa71ca4; 5 new, 150 total tests |
| BO-12 | Done (isolated QA) | 5549038; 2 new, 152 total tests |
| BO-13 | Done (isolated QA) | f746c0b; 4 new, 156 total tests |
| BO-14 | Done (isolated QA) | 969df8d; 4 new, 160 total tests |
| BO-15 | Done (isolated QA) | a6e4571; 4 new, 164 total tests |
| BO-16 | Done (isolated QA) | 5283365; 5 new, 169 total tests |
| BO-17 | Done (isolated QA) | c8d9b0d; 6 new, 175 total tests |
| BO-18 | Blocked (physical device/participant) | 3cc805c; 0 new, 175 total tests |
| BO-19 | Done (isolated QA) | e0226e6; 2 new, 177 total tests |
| BO-20 | Done (isolated QA) | 530341b; 5 new, 182 total tests |
| BO-21 | Done (isolated QA) | 3018a50; 5 new, 187 total tests |
| BO-22 | Done (isolated QA) | 8023bed; 5 new, 192 total tests |
| BO-23 | Done (isolated QA) | ddf5c00; 4 new, 196 total tests |
| BO-24 | Done (isolated QA) | 768e8e4; 4 new, 200 total tests |
| BO-25 | Done (isolated QA) | 26cd8fd; 4 new, 204 total tests |
| BO-26 | Done (isolated QA) | ee40825; 4 new, 208 total tests |
| BO-27 | Done (isolated QA) | f5cf76a; 1 new, 209 total tests |
| BO-28 | Done (isolated QA) | c44c0af; 4 new, 213 total tests |
| BO-29 | Done (isolated QA) | ddbd021; 3 new, 216 total tests |
| BO-30 | Done (isolated QA) | 2c8a3dd; 3 new, 219 total tests |
| BO-31 | Done (isolated QA) | e9a73d9; 3 new, 222 total tests |
| BO-32 | Done (isolated QA) | 5bdc4ef; 3 new, 225 total tests |
| BO-33 | Done (isolated QA) | 8677a31; 1 new, 226 total tests |
| BO-34 | Done (isolated QA) | 4b79645; 3 new, 229 total tests |
| BO-35 | Done (isolated QA) | cb1f3dc; 2 new, 231 total tests |
| BO-36 | Done (isolated QA) | fad78ec; 2 new, 233 total tests |
| BO-37 | Partial (native concurrency pending) | 14fde10; 2 new, 235 total tests |
| BO-38 | Done (isolated QA) | 5a18f65; 2 new, 237 total tests |
| BO-39 | Done (isolated QA) | 782ac9c; 2 new, 239 total tests |
| BO-40 | Done (isolated QA) | 3b225ee; 2 new, 241 total tests |
| BO-41 | Partial (native concurrency pending) | 4c83287; 1 new, 242 total tests |
| BO-42 | Done (isolated QA) | a92a10b; 0 new, 242 total tests |
| BO-43 | Done (isolated QA) | b6389c3; 1 new, 243 total tests |
| BO-44 | Done (isolated QA) | f923421; 3 new, 246 total tests |
| BO-45 | Done (isolated QA) | 4bf690a; 3 new, 249 total tests |
| BO-46 | Partial (browser QA pending) | a08db81; 3 new, 252 total tests |
| BO-47 | Planned | — |
| BO-48 | Planned | — |
| BO-49 | Planned | — |
| BO-50 | Planned | — |

## Iteration log

- Baseline: Core authorization, RLS schema and audit contract; 50 passing tests (synthetic / embedded DB). Next: BO-01 server-side session context contract. Pilot depends on actual client discovery, device and compliance gates.

- BO-01: server-only authorization contract with verified-session authority and current org/membership/site lookup. Forged request fields cannot elevate privilege; missing/revoked/expired sessions denied, provider/DB failures return generic denial, expiry rechecked after lookup. QA: 68/68 tests (18 added; synthetic contracts + existing embedded PostgreSQL), TypeScript and production-mode build passed; local static dashboard HTTP 200. Self-reviewed (not independent audit); no live identity provider, DB or protected route verified. Base 69d599bc5d9b052d03afa789d43d21bdf73838c0; code commit 1761718fb5eeb6805d8246e43e9d4f87f63555bc. Next BO-02: credential verification adapter; no production credentials or services.

- BO-02: opaque credential adapter reads only a fixed cookie, hashes it and verifies matching current server-side session record; duplicate/malformed cookies, expiry, revocation and forged claims rejected. 19 added tests, 87 total passed; typecheck/build and local root HTTP 200. Self-review; synthetic store, no provider issuing sessions or persistent identity integration, no browser login, no production claim. Base a0bd5cb5db806f42221d1da50a324962cd7630a7; code ca986cdaede4a5f6362d73c82c157e6818bcaf5d. Next BO-03 transactional PostgreSQL adapter.

- BO-03: Transaction-local tenant isolation tested on embedded PostgreSQL; role guard, dirty connection quarantine, callback scope, rollback and ambiguous commit behavior. Deployed driver still unverified. QA: 98 tests passed (11 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base 26de7c87eddf0836f3c64ea204113d1ec076b1c4; code c4096f4720ffb79cc538e112194635b77879197e. Next BO-04 protected API contract.

- BO-04: Protected handler factory composes verified session, SQL repository and RLS transaction, validates bounded JSON and selectors, hides inaccessible site IDs. Request→handler→embedded PostgreSQL→Response tested; local public route intentionally returns 503 absent live provider/pool. Actual login, deployed DB and mutation CSRF gates remain. QA: 111 tests passed (13 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base d48a2502b4a4d869dc69fdd601203614a5e9434a; code f2d7bbf54336cd2dac00a2bf713dab635d8cbbe0. Next BO-05 organization and sites.

- BO-05: Organization and site handlers enforce org-wide privileges, configured same origin, bounded validated inputs, protected owner provisioning and transactional audit. Synthetic onboarding authority + embedded PostgreSQL; tests confirm cross-tenant denial, duplicate conflict and complete rollback on audit failure. No real onboarding endpoint/provider. QA: 119 tests passed (8 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base 27799e1bf2f4b9ca620281aa0f4296d59e00d05a; code 9bbdd0374be764346a2fc3bed5e925a749fa3de2. Next BO-06 membership and roles.

- BO-06: Internal invitation, subject-bound acceptance, role and site changes, revocation and transactional audit. Owner grants/self-escalation blocked; cross-tenant, replay, expiry and revoked acceptance tested. Synthetic identity adapter plus embedded PostgreSQL; no external messages or production provider. QA: 125 tests passed (6 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base 62b4c74193022480998f9530828f0fd47149e5dd; code 4d149cd78518527733f9fd7b98a692b8d594536e. Next BO-07 audit query.

- BO-07: Owner/admin audit handler uses tenant scope, bounded filters and stable microsecond time/ID pagination; append-only database permissions tested. New composite index not yet measured on production workload. No live API provider. QA: 131 tests passed (6 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base 2ec5af8015f387ae3984ac0bd3315152ace36938; code 34fe2e7086a13c83665a477e5d9863110074e1f5. Next BO-08 platform QA gate.

- BO-08: Restored synthetic PostgreSQL snapshot into independent PGlite; verified original rows, RLS, immutable audit and synthetic session-store-to-credential-to-handler flow. BLOCKED for full acceptance: real identity provider/session, deployed QA pool, native restore, independent security review. Continue independent module development; no pilot or production claim. QA: 134 tests passed (3 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base e1a062af4135e9908df2b760357e45941a1b2dc2; code be7804a62e1d71154f12db0c3726568c4b5b9648. Next BO-09 People directory (independent isolated QA).

- BO-09: HR creates and deactivates minimal employee records; directory reads authorized by site, cross-tenant membership references denied, duplicate codes scoped to company, audit retains original deactivation. Request→handler→embedded PostgreSQL→Response tests; no sensitive labor or biometric data. BO-08 live release gate remains blocked. QA: 139 tests passed (5 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base b7a920e964e4d1495b750a2bb59eac7ca2649767; code fcb88a0e7ad76dee929753828081d3e6403f9574. Next BO-10 shifts and calendar.

- BO-10: Planned shifts with explicit instants, overnight/DST local projection, in-range nonoverlapping breaks, employee-row serialization, conflicts and append-only revisions/cancellation. Synthetic session and embedded PG; native multi-connection and real calendar UI still pending. QA: 145 tests passed (6 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base 018019eda66afd468d08f18e22fa5a5b1814edfd; code 833ac81df167b5fb541e77681f4195c92b97a54b. Next BO-11 persistent attendance events.

- BO-11: Four authenticated self-confirmed mark actions persist with stable sequence, active employee and site binding, separate claimed device and received times, append-only policies and atomic audit. Synthetic session and embedded PostgreSQL; no official attendance, biometric or offline claim. QA: 150 tests passed (5 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base bd50ca34a2d1ca81a6c18de677edcefa9cb8faac; code fa71ca477c918cc73c92d014f445101361b7eee9. Next BO-12 idempotency and receipt recovery.

- BO-12: Immutable request key/digest, scoped unique index, identical replays return same receipt after later transition or time-skew window; mismatched payload conflicts; GET recovery only current employee/site/tenant; atomic audit occurs once. Embedded PostgreSQL and synthetic sessions; native concurrency and actual totem device identity pending. QA: 152 tests passed (2 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base c479d7fe8e220a774db8653218540c7cde3e1aec; code 55490389ec3c9f1cb8ab7504e3eb5a610dbe4801. Next BO-13 shared terminal and alternative credentials.

- BO-13: Local /totem HTTP 200; explicit fictitious QR text or profile+code, confirm/cancel, timeout and reset. Server contract verifies terminal and separate credential proof, binds employee/site and records source/device without credentials. Synthetic adapters and embedded PG; no real QR camera or credential issuer, biometric or hardware claims. QA: 156 tests passed (4 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base 29b02785e8240ceef8f646f25edf69c56262090a; code f746c0b5b60d7e7838cf07320db5a2b0e638c7c8. Next BO-14 history/exceptions.

- BO-14: Separate claimed device, server receive and DB synchronization timestamps; legacy unknown left null. Self/HR site-scoped history, stable pagination and operational clock/sync flags without inferred punches. Synthetic QA, no offline worker or official attendance. QA: 160 tests passed (4 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base 6b943f83560fc41dc46a2ea220883487035aa477; code 969df8d90f949a1373d706568a92063cdd01106c. Next BO-15 correction requests and approval.

- BO-15: Explicit correction proposal for existing event and independent HR approval/rejection; requester cannot decide, reason required, RLS/site/employee scope, original mark and receipt unchanged. Append-only decision and audit; no payroll or inferred/missing punch. Synthetic session and embedded PostgreSQL. QA: 164 tests passed (4 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base b9f1e55e2201e940430ec1010890596d1f3b1c99; code a6e45712a0973e67e5052c520ca868276212d96c. Next BO-16 attendance reports and export.

- BO-16: Report totals count actual four event types, preserve original timestamps and explicitly project approved correction separately. Scoped self/HR review, formula-safe CSV, bounded range and fail closed over 5,000 events. Synthetic identity and embedded PostgreSQL, no payroll claim. QA: 169 tests passed (5 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base 87ae6a6a3983bfb5b5bec0e3fa97bd1e3bc920be; code 52833656ced2153cbc905ff56a2bb52576b7e421. Next BO-17 consent and independent 1:1 credential contract.

- BO-17: Opt-in self-consent with explicit version, expiry, withdrawal and two independent alternatives. One-to-one provider boundary verifies selected scope, challenge, consent and liveness evidence; refreshes consent and returns ephemeral result, not a mark. No imagery/templates/models or production proof; synthetic tests only. QA: 175 tests passed (6 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base 49f0214a0e2c87cd3600dcb7365f6bed9dde233c; code c8d9b0df9f139de27b37633490058bbf8e0823c4. Next BO-18 physical device test matrix.

- BO-18: Physical PC/Android, consent, PAD, QR/code and data handling acceptance matrix plus sample 20-attempt protocol prepared. No device/participant/real credential engine available; actual physical validation BLOCKED. Docs-only change; last verified unchanged code suite remains 175 tests. Continue BO-19 synthetic QA; not a physical acceptance pass. QA: 175 tests passed (0 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base 1ba4038bdf09d81255d3397f162c87561f2b2c3b; code 3cc805cccd7b47c931974fd4387a5713ed836685. Next BO-19 synthetic end-to-end attendance QA.

- BO-19: Single actual embedded PG fixture drives invite→accept→employee→shift→terminal rejection/confirmation→network loss before and after committed request→idempotent recovery→four punches→correction→HR report→tenant isolation. Pure client pending-state contract, no real offline storage or network/physical test. BO-08 and BO-18 release gates remain open. QA: 177 tests passed (2 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base aec35c29ee7ea0750b32e294438fe2420cd0b071; code e0226e6428771a765b5d8af1aecaeb07047abcb3. Next BO-20 CRM accounts and contacts.

- BO-20: Own account/contact entities, normalized site/company duplicate checks, safe filters and edits, audit without contact payload; CRM scoped permissions and cross-tenant rejects. Synthetic contact values in embedded DB; no outreach. QA: 182 tests passed (5 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base ac29d9a76e9cbf4a89a15a9f7c7572b282ccb208; code 530341bfe0aafc5198ce28ee63af47ab4a1e6c29. Next BO-21 prospects and opportunity pipeline.

- BO-21: Account/contact-linked opportunity, active sales owner and next action, guarded transitions, revision/history and site-scoped board. Won requires later quote acceptance. Local simulated /crm board HTTP 200, shared transition policy; API tested with embedded DB and synthetic identity. QA: 187 tests passed (5 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base 7e0714bd02e1561c1c6449644c74d7216c40eb4b; code 3018a50c25c06cf123e205185a9c93ac6d599b78. Next BO-22 quotes and immutable versions.

- BO-22: Quote versions and lines are immutable with explicit validity, CLP/USD fixed currency, BigInt exact totals beyond JS safe-integer tested, stale edits and immature stages rejected. No actual send, tax calculation, acceptance, payments or invoicing. Embedded PG and synthetic sessions. QA: 192 tests passed (5 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base c5413e670c2fe9580dec9b130b34bb2b13fbb391; code 8023bed7ec26e67ba6a316c1db730deb40f42edc. Next BO-23 quote acceptance and one order.

- BO-23: Confirmed evidence reference and sales permission, latest unexpired quote line reconciliation, unique order + immutable acceptance + won pipeline + histories in transaction. Replay returns existing order; competing acceptance conflicts; forced rollback tested. Synthetic evidence only, no external acceptance or payment. QA: 196 tests passed (4 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base 376350475c5041098a80010fa7e02eb39d94d0c5; code ddf5c0002c991c87231dabd71d433605a1ad4a51. Next BO-24 work planning and assignments.

- BO-24: Order owner, due dates, bounded tasks, active site operations membership and explicit assignment/reassignment history. Order row lock and revision checks; start/complete only by assignee; no automatic closing. Work projection excludes amounts. Embedded PostgreSQL synthetic QA. QA: 200 tests passed (4 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base 1fd587df51585cc8d07204e5ebf729fee17e4af9; code 768e8e4e4b2398a01ebb088f7457e8e2ff60c685. Next BO-25 evidence and incidents.

- BO-25: Scoped text-only synthetic attachment metadata/content digest and safe download, immutable evidence, owner/assignee upload and distinct manager/operations evidence-read grant; sales denied. Incidents block work until owner resolves last open incident, restores previous stage, no auto-close. Synthetic QA only. QA: 204 tests passed (4 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base bfc69b3fe74447fc0b56b1ecb3439038a3c90a58; code 26cd8fd1248ac0dbaeec4813002a8ca9ba4f0814. Next BO-26 separate approval and close/reopen.

- BO-26: Site-scoped owner submission requires completed tasks, fresh evidence and no open incidents; distinct manager review denies contributors even after role changes. Rejection/reopening resets a chosen task, requires fresh evidence and retains immutable decisions/history. Synthetic embedded QA only. QA: 208 tests passed (4 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base 0f42730382c869cd78c8f66c0f1838f3ada6ffa3; code ee4082527a94b0ffeb5c4238b81c7ebc9d15846b. Next BO-27 integrated CRM-to-work QA.

- BO-27: One fresh embedded PG fixture exercises actual domain handlers from account/contact through sale, immutable quote revision, acceptance replay, work tasks, incident, evidence and independent closure. Wrong-tenant, stale, unconfirmed, conflicting and blocked operations rejected; final database state reconciled. No real customer, browser session or payment. QA: 209 tests passed (1 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base f6c0fd5d4cc7d53b6b467643a9526d2bd07bab45; code f5cf76a4578f6e0411f71ec01ede3f4913c225d8. Next BO-28 exact money and currency model.

- BO-28: Shared CLP zero-decimal and USD two-decimal money contract with canonical minor-unit strings, BigInt, bounds, strict major-unit conversion, same-currency arithmetic and no floating point or implicit exchange. Quote validation uses it without regressions. No real financial transactions. QA: 213 tests passed (4 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base b5c9ca4e39caeab99b95280405e1872a5caf7f19; code c44c0af69096ee5cc740fc225607fba740ec7d15. Next BO-29 accounts receivable and sales records.

- BO-29: Scoped finance-only immutable receivable from locked accepted order, exact amount and currency, one order and normalized external document reference, strict issue/due dates and filters. No real invoice, DTE, revenue recognition or cash movement. Embedded PG QA. QA: 216 tests passed (3 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base fdd8ef1c1fe3eaf0f59b00454195ae13f0f7c064; code ddbd0215b73f14e4444af963b8d362575e9eef36. Next BO-30 expenses and payables with separate approval.

- BO-30: Categorized exact-currency expense/document with dates, pending queue and site-scoped distinct manager decision. Immutable approval/rejection and original document, self-approval even after role change denied, finance-only history. No real vendor or payment. QA: 219 tests passed (3 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base 23bb957960b0f840efe26df38a7e70fbabc35c07; code 2c8a3dd84e298832c9eeb564f8ebd1736dd3c0c2. Next BO-31 partial payments and reversals.

- BO-31: Approved obligation, exact currency amount, document settlement guard row lock, canonical digest/idempotency, unique external reference, full immutable reversal of original only once; balance and history from one GET snapshot. Synthetic QA for AR/AP, mismatch/overpay/duplicate/role/scope. No bank transfers or actual cash proof; native concurrency still needs QA. QA: 222 tests passed (3 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base acf5f2d63eb50334ee2f094167ae3064bda6f293; code e9a73d947b2d93ab52bb31a72d867a42c82d3956. Next BO-32 cash movements and reconciliation.

- BO-32: Immutable manually confirmed cash movements and one-to-one matched settlement events, exact amount/currency/direction, scoped unique references and snapshot per-currency signed net plus unmatched differences. Synthetic records only; no bank verification; corrections require future audited workflow. QA: 225 tests passed (3 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base a032e0a0dee0f4b07c7bfa16121e688772bf1456; code 5bdc4efe552994815f01e28c1da40567e3ecd34b. Next BO-33 financial report and integrated commercial QA.

- BO-33: Single-snapshot currency-specific operational totals, approved versus pending/rejected AP, due and overdue balances, separate confirmed cash and unmatched amounts. Fresh handler-to-embedded-PG journey creates quote revision, accepted order, receivable, partial settlement and cash match plus USD outgoing AP, cutoff and scope tests. Current approval/match state, not historical accounting or bank proof. QA: 226 tests passed (1 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base 022edc9df17548496f4fa15639ca521ca25869c2; code 8677a3184804e663ebf0bc43ea7913693954b703. Next BO-34 inventory catalog warehouses units.

- BO-34: Immutable site-scoped catalog SKU, warehouse and location identifiers with normalized uniqueness, composite location/site parent constraint, separate read/write permissions and audit. Exact integer pieces or thousandths kg/l/m via canonical strings. No inferred stock. Synthetic QA only; label amendments/archive deferred until stock rules. QA: 229 tests passed (3 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base 2a13b3f3eb62bd457193520816827ff1ba28978f; code 4b796453d6bd871cee097ddd388b262854560171. Next BO-35 purchase orders and partial receipts.

- BO-35: Site-bound multi-line purchase with exact item units; explicit single-line receipt at scoped location, immutable normalized reference and canonical retry digest, purchase row guard and no overreceipt. State derived from receipt totals. Synthetic QA, no actual procurement or native concurrency claim. QA: 231 tests passed (2 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base db666990456e72d50d3529bf5574325b165bdcf7; code cb1f3dc747bc8fb0b9f06a1406ff9d9b0e2b0474. Next BO-36 stock ledger and adjustments.

- BO-36: Security-invoker receipt + immutable adjustment ledger, exact scoped stock snapshot and traceable reason/actor/reference, position guard and no negative adjustment; retry does not duplicate stock, no stock from unreceived order. Availability before reservation equals on-hand; native concurrency and physical stock pending. QA: 233 tests passed (2 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base 1d8dac4d6797072ef1e3d2803cf8cb9e962d2066; code fad78eca7caa16bbc24d10df4e1bf3d8116b6c67. Next BO-37 reservation and release with concurrent guard.

- BO-37: Order-linked immutable reservation/release, shared position guard upsert and exact available stock prevents adjustment of reserved amount. Competing submitted requests with serialized single embedded lease produce one success and one conflict; no native multi-connection PG proof. PARTIAL: independently verify concurrent native connections and rollback on real QA PostgreSQL before release; continue BO-38 isolated. QA: 235 tests passed (2 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base 5f4f7b3627ff4d45ab5feaf75d364463b485563a; code 14fde10f7ae6c66519b3adcd78ca5b93b3b7c20f. Next BO-38 preparation and dispatch (isolated; native concurrency gate remains).

- BO-38: One assigned shipment per active reservation; explicit release before assigned actor dispatch, cancel before dispatch, retry-safe event history. Dispatch consumes exact reserved amount as kardex outflow atomically and reservation no longer active. General release prevented while shipment owns reservation. Isolated QA only; native concurrency still pending BO-37. QA: 237 tests passed (2 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base 2b61113aa8a8a33912cbf2a1e33a35eb77ad70af; code 5a18f653adcbf4c96cc467e2d7a916956882af7a. Next BO-39 delivery confirmations, evidence and shortages.

- BO-39: Assigned actor confirmation after dispatch, exact partial delivered/missing quantities with bounded text evidence, digest of label and reason; immutable unique retry-safe events and no over-accounting. Shortage explicit, no automatic return; no real recipient or evidence verification. QA: 239 tests passed (2 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base 95945f894228477ad5c4ad2b13e3627b9f0e3da6; code 782ac9c476b5a3d506d9c41cca21ff96723de484. Next BO-40 physical returns and stock/order reconciliation.

- BO-40: Warehouse-confirmed restockable returns bounded by source delivered/missing event, unique reference and replay-safe immutable stock inflow through same position guard. Reconcile each shipment/order by item/unit: dispatched equals retained + unresolved + returned + pending. No automatic restock from missing, no refund or physical claim; isolated QA. QA: 241 tests passed (2 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base 5906c69806667587e03ab21f4822a1b093d620e7; code 3b225ee2480f39e580fde4ef4fd79986ef27611c. Next BO-41 integrated logistics QA (native concurrency remains open).

- BO-41: Fresh synthetic identities only then actual handlers create accepted sale, catalog, purchase and partial receipt, competing serialized reservation requests, release, dispatch with forced audit rollback, partial delivery, missing and returns. Stock and order reconcile; tenant and role isolation. PARTIAL because native multi-connection concurrent evidence still unavailable; continue isolated management QA. QA: 242 tests passed (1 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base 346eadce122954d2bab7b1ba937335c806c2c9b4; code 4c83287b1a466b65fd4b32cfbad25960ab64e0ec. Next BO-42 management KPI dashboard (isolated).

- BO-42: Site-filtered management aggregate counts from attendance/CRM/stock/logistics and exact per-currency finance totals, no PII. Actual synthetic cross-domain journey verifies static QA snapshot; date and tenant/role filters, no live data claim. /management root smoke verified HTTP 200 and 1200 CLP QA cash. Source snapshots separate. QA: 242 tests passed (0 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base baf5859cee596834fed908c0e7924e73008c39a2; code a92a10bb08e266c41a11fb8d80c434bbda371be8. Next BO-43 internal approval queue and threshold alerts.

- BO-43: Manager-only read-only pending/decision queue backed by existing independent work and AP decisions; explicit count threshold scans with immutable observations and once-only acknowledgements without applying approval. Tests actual work and payable queue/history, trigger/replay/threshold and role isolation. No external notification, auto-approval, worker or real data. QA: 243 tests passed (1 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base e5b71b82708ff0921413fa3f62ae150e4328afdb; code b6389c37e96db9dc22a3175ad10a923560f20d17. Next BO-44 CSV preview validation and atomic import.

- BO-44: Strict bounded CSV parser, mapped minimal employees/account/SKU create-only import via domain permissions, row-level preview and duplicate report, confirmation and bound digest, full transaction/rollback and batch retry receipt. Reject formula-like data, foreign scope and stale duplicate; no raw CSV stored or real customer data. QA: 246 tests passed (3 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base 60909e914fb68b5c49cb28a8252094fc563bb319; code f9234213eccfed3b2db325cf41cf35b8766b500e. Next BO-45 connector registry and adapter contracts.

- BO-45: Org-wide authorized registry with selected active site, unselected/synthetic only; no secret/URL/live fields, bounded transient-only read-only probe retry and sanitized receipt, timeout no overlap. Clock candidate validated scope/time/action, no biometrics or official mark. Real clock/ERP/agent providers remain external gates, no network or workers. QA: 249 tests passed (3 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base 0d71648cffe2f79cf5b2de7a9a1129a32c87cf8b; code 4bf690a8511b235fbfa8fb9b3cc2a7fb34490e2a. Next BO-46 PWA accessibility and browser performance QA.

- BO-46: PWA manifest, generic offline-only cache with protected requests untouched, offline live-region, skip/focus/reduced-motion/touch targets. HTTP before/after bytes and TTFB documented: small shell increase, no speed claim; 3 new VM/jsdom tests. PARTIAL: Chromium binary absent and cloud browser could not reach isolated localhost; native viewport/install/offline/browser performance still unverified; reproducible browser QA script prepared. QA: 252 tests passed (3 new); typecheck, build, local dashboard HTTP 200. Self-reviewed; no production release. Base 1c661b35f11f5e65e9af9ed2d5418d81620562db; code a08db81bd6e28a2cc7d236ce433feeeddb833abf. Next BO-47 cross-domain hardening and release gate.
