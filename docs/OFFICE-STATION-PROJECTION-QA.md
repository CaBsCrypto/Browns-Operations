# Office 3D station projection / capability contract (unrouted synthetic QA)

The office projection is a **read-only, server-side QA function** in `qa/office-station-projection.ts`. It uses the existing tenant transaction, trusted server session, current membership/site repository and action authorization; no role or organization comes from a selector, and unauthorized stations fail closed before domain queries. The schema fixture is separately disposable, not the current live app or the existing browser dev fixture instance. Existing real domain handlers mutate its migrated synthetic SQL records; both office projection and management queries read that same disposable DB.

## Capability map

| Current authenticated membership | Station(s) | Existing permission |
|---|---|---|
| owner/admin | six stations, including one selected station or `all` | management:aggregate, current permitted site |
| hr | people | people:directory |
| sales | crm | crm:read |
| manager | work | work:read |
| warehouse | inventory | stock:read |
| operations | logistics | logistics:read |
| finance | finance | finance:read |
| security, employee, support, inactive, expired, unknown | none | no office capability exposed |

Office scope is deliberately **narrower** than the application's grants: finance may have app management aggregate access, manager may have approvals or directory, operations/warehouse may have multiple read permissions, but each module role sees only its assigned office station. Security/access is not exposed because no matching real station aggregate is implemented. No module grant changes, no write capability or approval control. Site selection must be explicitly authorized; tenant mismatch, missing membership/site, inactive/expired session and invalid selector fail closed. Capabilities represent role-permitted stations, not the state of a real office.

## Data minimization and semantics

Projection output contains station ID, read-only capabilities, projected counts or finance currency totals, explicit synthetic source and as-of range. People exposes active headcount only (deliberately excludes even small-cohort attendance counts, names, hours, shift or biometric inferences); office never reads attendance event rows. CRM open/won, work open/closed/blocked, inventory positions in stock/reserved, logistics dispatched/pending/unresolved shortages use narrowly scoped aggregate SQL equivalent to the existing management query. Finance uses existing financialTotals with exact canonical currency minor-unit strings, pooled AR/AP/pending/cash net only, not individual obligations, payroll or bank verification. No customer/employee IDs, contact or shipment records, references, names, notes, timestamps of an individual, or credential data. Empty means all projected numeric counts zero or no financial currency rows, **not** proof that the underlying module has no historical records. No speculative task status: a station that cannot be queried fails the request rather than silently filling fake values.

Multiple station snapshots are sequential READ COMMITTED statements, not one cross-station point-in-time snapshot. The QA count SQL intentionally does not call the full management aggregate for module roles, which would read beyond the role's assigned station. Regression tests compare projected counts with existing managementKPIs after actual mutations. Future production design should extract shared narrow aggregation queries in reviewed server code to prevent drift and review minimum cohort/finance exposure rules before publishing.

## Validation and future integration

Tests use a new in-process PGlite database applying the existing migrations. Actual people-directory and attendance, CRM pipeline/quote acceptance, purchase receipt/reservation, shipment release/dispatch/missing delivery, receivable/payable handlers operate on fictional records. All office station readbacks are compared to actual management result (except attendance is deliberately excluded); module role views match admin selected summaries. The tests also assert every other station and global-all denied for each module role before reading domain records; restricted sales site and tenant mismatch, missing/expired/inactive/revoked identities, selector injection, invalid dates and empty outputs. Direct query interception verifies only one allowed station aggregate per module view. No public MCP or HTTP endpoint, no 3D site redeployment, no real users, database persistence or authentication provider.

Future API/MCP registration requires independently authenticated session delegation, authorization re-evaluated per request, explicit organization/site selection, bounded rate limiting, read-only scope, audit and privacy review. The QA source is not the public office and must never be enabled against a real database.

### Additional privacy and accounting checks

Even a headcount or pooled finance total may reveal changes to a small cohort/business by differencing repeated snapshots or joining with outside knowledge. The QA emits no individual attendance metrics, but this is not a guarantee of anonymity. A production governance review must decide minimum cohort/entity thresholds, suppression or coarsening, purpose and audience controls, bounded refresh/rate, retention, audit and disclosure rules. No public office dashboards or external agent access without that review. Actual simulated CLP and USD cash/obligation handlers are tested against management parity, including signed negative USD cash net. Same-tenant site isolation is checked first with an empty second site, then after creating fictional person and USD cash at that site; source site stays unchanged, and a site-scoped seller remains denied. SQL interception confirms no INSERT/UPDATE/DELETE or other mutating statement during projection; expiry during read aborts before returning any result.
