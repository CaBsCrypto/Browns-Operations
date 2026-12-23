# Brown's Operations

Early-stage modular platform by Browns Studio. This public scaffold uses only newly authored demo code and synthetic fixtures. It contains no customer records, external credentials or deployed biometric matching.

## Run

Requires Node 22+ and npm.

```sh
npm ci
npm test
npm run typecheck
npm run dev
```

Open localhost:3000. The demonstration includes a dashboard and ten-module navigation. People/Access supports declared synthetic profiles, an explicitly simulated verification, and four explicit attendance actions, separated from any access or official attendance decision. Other modules show development status. Demo state is ephemeral, not a database. Automatic Vercel deployments and cron are disabled.

Roadmap: Core security → People/Access lab → CRM/Work/Finance → Inventory/Logistics → integrations and real-world pilot review. No claim of official labor records, physical door integration, biometric accuracy, payment or fiscal processing. The public repository does not include inherited private code unless rights, secrets and privacy have been reviewed.
