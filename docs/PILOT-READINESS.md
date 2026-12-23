# Brown’s Operations · Pilot and SaaS readiness
**Status: NO-GO for release; prepared discovery and acceptance plan, no customer identified or contacted, no pilot started.** Public generic template; do not fill actual customer details here.

## BO-48 — discovery and work order (blocked until client scope is confirmed)
Hold a short discovery with the business owner and actual operators. Define scope first, not hardware purchase or a fixed implementation quote.

| Discovery question | Why it matters | Evidence required |
|---|---|---|
| What business sector, locations, shifts, approximate staff/transactions/SKUs? | Tenant/site model, test volumes, support and flows. | Authorized aggregated counts, not employee identities. |
| Which task is urgent: attendance/access, sales/collections or stock/dispatch? | Select one measurable baseline and acceptance owner; other modules stay visible. | One actual workflow described by client sponsor. |
| What current attendance clock brand/model/firmware, installation and supported SDK/export/API? | Do not assume fingerprint or facial device interoperability. | Manufacturer documentation and permission for lab evaluation after commercial interest. |
| Is the current system official attendance, door access, or both? | Separate physical access and work marks; do not replace authoritative source prematurely. | Client-approved existing source of truth and qualified local regulatory review. |
| What accounting/ERP, DTE, payroll, stock and customer systems are authoritative? | Determine read/ write directions and avoid duplicate data. | Bounded test export with fictional data or explicitly authorized anonymized sample; no actual credentials by email. |
| Who approves expenses, order closure, warehouse adjustments, dispatch and employee corrections? | Separation of roles and audited decisions. | Responsibility matrix by role/site. |
| What is the actual pain (minutes spent, errors, repeat work, missed orders)? | ROI not promised without measured baseline. | Baseline interval, numerator/denominator and decision owner. |
| What privacy, retention, security, availability and support requirements apply? | Select authentication, backups, encryption, data retention and non-biometric alternatives. | Written scope and applicable review; no real biometric templates before approved data handling. |
| What budget range, procurement process and acceptance milestones are possible? | Separate paid discovery/pilot from rollout, hardware and support. | Approved statement of work and stop criteria. |

### Proposed first private test (before customer data)
- Authorize isolated QA environment and select identity and database providers. Run BO-08, 37, 41 and 46 gates; keep deployment disabled until explicit authorization.
- Use a single shared phone/PC as a totem (not employee devices). Verify explicit identification/confirmation and alternatives; use only fictional people or consenting volunteers under a private test consent process. Separate access from attendance. No automatic scanning of passers-by; no production data or payroll.
- First demo shows a full operational chain against synthetic fixtures (CRM quote→order→recorded settlement; stock→dispatch→return) and labels simulated or not connected components.
- Agree the minimum pilot slice, roles and data sources. Do not enter production financial, biometric or employee records in the public repository.

### Deliverable for signed diagnosis
One-page process map, stakeholder/role matrix, hardware compatibility decision, integration boundary, source-of-truth list, data retention/consent & alternative credential plan, baseline metrics and scope/price proposal approved by the customer. Until confirmed, BO-48 is **blocked**.

## BO-49 — marcha blanca (blocked by BO-48 + release gates)
Recommended controlled one-site pilot; exact size and duration to be agreed, not a commitment. Keep current approved attendance/ERP/warehouse processes running in parallel, invoke neither payments nor official attendance changes. Start with 10–25 authorized participants only if client and privacy reviewer approve. Review daily incidents, then compare a defined baseline, do not infer deductions or employee performance. 
| Flow | Test evidence | Proposed initial acceptance target (subject to agreement) |
|---|---|---|
| Entry/break/out | attempted and accepted with timestamps; rejected, cancelled, lost connection, alternative credential | p95 time to mark ≤5 s in agreed conditions; 0 accepted unauthorized cases in test set; all failures recoverable without duplicated mark. No accuracy claim without sufficient observed samples. |
| Commercial | explicit quote revision/acceptance, order, partial payment, independent evidence | 100% sampled order-to-document links and exact per-currency reconcile; 0 duplicate records on retry. No bank or DTE processing unless separately verified. |
| Logistics | receipt, reserve conflict, dispatch, shortage and physical return | 100% sampled quantity reconciliation; 0 reserve over-allocation across native simultaneous tests; no unconfirmed returns. |
| Operations | support incidents, response and recovery | agreed incident response/resolve targets, all critical issues closed, restoration observed with native database. |

Measurement: time recorded by an authorized observer or system receipt, baseline vs pilot on equivalent tasks, count all attempts including failures, report sample sizes and environment. Separate fixture evidence from physical evidence. Record consent/withdrawal and alternatives; protect individual details; only aggregate results in review. No automatic sanctions, payroll, access penalties or actual transfer based on experimental results. If misidentification, unauthorized access, data leakage, discrepancy or device failure arises: stop affected path, retain minimal approved incident evidence, revert to existing source, review and retest. Reopen step before advancing. Pilot output: signed outcome report, issues/priorities and customer acceptance decision. Until actual pilot evidence, BO-49 is **blocked**.

## BO-50 — SaaS readiness (blocked by BO-49)
Second company's onboarding must be separately authorized using real provider, isolated tenancy and vetted data import. Synthetic QA has separate org/site/role checks and a reconstructed database; this is not a second real customer launch.
- [ ] Provision organization/site and least privileges, test invite/revocation, explicit provider scopes and tenant-aware backups/restore.
- [ ] Confirm plan limits (users, sites, storage, requests, integrations, support) and actual infrastructure costs. Turn off costly always-on workers by default. Set usage alerts; separate installation/hardware/third-party costs.
- [ ] Define data processing, deletion/export, retention, security review and SLA; resolve current advisory scan and all native/browser gates.
- [ ] Native concurrent tests: order acceptance/replay, attendance idempotency, reserve/adjust/dispatch/release/return; two tenant IDs and two real runtime connections.
- [ ] Wire actual app endpoints/authentication and user interface to approved environment, with clear unconfigured/error states; validate deployment protection and rollback. Frontend fixtures must never be mistaken for active business data.
- [ ] Verify browser install, accessibility and mobile; test actual clock/SDK only after provider permission.
- [ ] Run first and second controlled pilot, measure customer acceptance and support economics; obtain explicit rollout approval.
- [ ] Go/no-go signed by owner, customer sponsor, security/data owner and technical reviewer. A NO-GO stops release but allows isolated fixes.

No production deploy and no real customer activity. The next decision is isolated QA infrastructure/provider and which workflow the customer wants first. See SECURITY-RELEASE.md for gates.
