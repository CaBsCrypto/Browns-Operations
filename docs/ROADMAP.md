# Implementation roadmap

Each phase moves from planned → coded → isolated QA → user/pilot validation → released. Never conflate test fixtures or UI state with real production events.

| Phase | Scope | Initial exit evidence |
|---|---|---|
| E0 | Source audit and independent project | Public-safe starter, successful build/tests, private material not published |
| E1 | Core identity, companies, sites, roles, audit | Tenant DB constraints and row policies, server-side policy, auth adapter and real QA DB |
| E2 | People/Access demo and pilot | Employee, selected credential, explicit attendance, audit receipt, correction, alternatives and physical/controller validation as applicable |
| E3 | CRM and Work | Lead → quote → accepted work order, idempotent and authorized |
| E4 | Finance | Invoice reference, receivable/payable, confirmed payment and reconciled balances with precise money |
| E5 | Inventory and Logistics | Purchase/receive/reserve/ship/deliver/return with reconciled stock |
| E6 | Management and integrations | Data-source-backed metrics and explicit scoped controls; phone/desktop usability |
| E7 | Customer pilot | Contracted workflows, approved data handling, measured KPIs, parallel compliance checks |
| E8 | SaaS | Verified second tenant, onboarding, volume and support model, operational procedures |

Keep deployment disabled in development. Do not connect real biometric templates, customer records, payments, payroll or hardware until each acceptance gate is cleared.


## Detailed execution

- [50-step Scrum backlog and acceptance gates](SCRUM-BACKLOG.md)
- [Execution status and verified evidence](EXECUTION.md)
