# BO-47 — Security, recovery and go/no-go

## Technical evidence (isolated QA only)
- Transaction boundary explicitly uses READ COMMITTED to avoid stale reads when native row locks wait. Runtime must not own tables/views, bypass RLS, inherit owner privileges, create roles/databases/schema objects, or replicate. Every operations table must have enabled and forced RLS; all views must be security-invoker; materialized views are rejected. New tests exercise dirty isolation default, definer-owned view and schema CREATE rights; native two-connection contention for logistics verified in PostgreSQL 16.16 on c2bb5f5; other production load and native recovery remain unverified.
- Cross-domain restore test creates all 32 migrations; executes commercial/attendance/logistics and approval/alert handlers using synthetic identities, dumps embedded data, restores to independent database, compares aggregates, decision and alert history, checks all domain tables/views and verifies unscoped reads empty. This is not native PostgreSQL backup/restore or a disaster recovery SLA.
- Reviewed route/mutation design: authorization and active tenant/site in server transaction, fixed parameterized SQL except whitelisted config, same-origin JSON writes for domain handlers, immutable audits/financial/stock events, no raw biometric templates, no real bank/device integrations. Public root/CRM/tótem/management are synthetic demos. Only core context route exists and returns 503 without real configuration. Protected API factories are testable but not wired to a real provider.
- DEPENDENCIES: package-lock has 213 entries, 207 registry-resolved with integrity and 6 bundled optional dev transitive entries. Direct runtime Next/React/ReactDOM pinned. npm audit --omit=dev attempted at 10:19 UTC; registry DNS EAI_AGAIN, **no contemporary advisory verdict**. Must rerun a registry-backed dependency scan and resolve findings before release.
- Public repository tree at pre-hardening head contains 167 blobs; no .env, private-key, database/dump, node_modules or .next path. Local text pattern scan of 157 source/docs/script/public files found no candidate private-key/GitHub/API/AWS or credentialed database URL patterns; narrow heuristic, not an independent secret scan. No private SalesAgent source copied.
- No production changes: vercel.json disables git deployment and cron; no outbound network connectors, actual attendance/payroll, money movement, supplier or customer records. Browser service worker caches only generic offline page; no sync, protected responses or real data.

## Release gates (NO-GO)
| Gate | Current state | Evidence to close |
|---|---|---|
| BO-08 | embedded restore and session contract; not real | Prospectively authorized QA DB + actual login/session issuer and MFA where needed, restricted role and native backup + restore test; separate review. |
| BO-18 | physical device tests not performed | Authorized consenting testers, actual PC/Android camera, PAD, alternative credentials and privacy checks. |
| BO-37 / BO-41 | native logistics E2E, two backend PIDs in both reservation races, rollback and reconciliation passed in disposable PostgreSQL 16.16 | Closed for isolated logistics QA; production load and customer rollout still unverified. |
| BO-46 | PWA fallback tests/HTTP comparison; browser unavailable | Desktop/tablet/mobile rendered check, keyboard/screen reader, installability and actual offline/reconnect, measured performance. |
| BO-47 | local recovery/regression, native logistics race and npm audit (0 reported production-dependency vulnerabilities on c2bb5f5) | Independent security review, native backup/restore, real auth/QA configuration and privacy review; no critical findings unresolved. |
| BO-48–50 | no agreed customer pilot, hardware or release authorization | agreed scope, real pilot success, second tenant onboarding, support and explicit release decision. |

Do not claim official attendance, certified biometrics or production-ready security. The initial customer system remains the source of truth until validated. No deployment, real data or connection enabled. Retain evidence and repeat exact tests after any change.
