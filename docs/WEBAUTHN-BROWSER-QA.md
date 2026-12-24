# Optional browser WebAuthn QA (virtual authenticator only)

This opt-in test runs the actual browser `navigator.credentials.create()` and `navigator.credentials.get()` APIs in an **isolated, disposable Chrome virtual CTAP2 authenticator**. Unlike manually assembled vectors, Chrome generates the attestation and signed assertions itself. The existing pinned SimpleWebAuthn adapter verifies those bytes. No actual person, device, account, fingerprint, face or real credential was used. This is not a physical device, biometric, or proximity test.

## Run locally
On a reviewed local test computer, supply an existing Chrome for Testing/headless shell binary and OpenSSL. No browser download or app deployment is required.

```bash
BROWNS_BROWSER_WEBAUTHN_QA=1 \
BROWNS_QA_CHROMIUM=/reviewed/chrome-headless-shell \
npm test -- src/__tests__/core/terminal-webauthn-browser.test.ts --maxWorkers=1 --disableConsoleIntercept
```

The test creates an ephemeral localhost-only HTTPS page on a kernel-selected loopback port and temporary self-signed certificate with SAN localhost. The separate owned Chrome process accepts only that ephemeral certificate's SPKI (no global certificate bypass or system trust-store change). It uses a temporary profile, loopback-only CDP port selected by Chrome, disables background network facilities and resolution of external hostnames, and navigates only to its own page. The fixture has a restrictive CSP, no external assets, no form, no application API or customer credentials. The isolated container requires Chrome's no-sandbox flag; never use that as a production setting. The test stops only its own Chrome process, closes the HTTPS/CDP connections and removes the temporary profile/cert files after shutdown. CDP opening is bounded to five seconds; closed/failed sockets reject all pending commands, and commands share a 30-second work deadline before cleanup. Default test invocation explicitly skips the opt-in test; no browser launch.

## Observed evidence, 23 Dec 2026
Google Chrome for Testing **159.0.8154.112**, Node 24.24.0, adapter uses pinned SimpleWebAuthn 14.2.1.

- HTTPS origin `https://localhost:<ephemeral port>` and `isSecureContext=true` verified. Exact localhost RP ID.
- Browser registration with ES256, resident key required, UV required and attestation none yields verified candidate (no activation claim).
- Independent browser assertion on a distinct server challenge demonstrates virtual credential key possession; adapter returns enrollment proof.
- A third fresh browser assertion, for a bound synthetic terminal/employee/session/action challenge, verifies UP/UV/signature through the adapter. Pure challenge contract consumes it once; second attempt with consumed record rejected.
- Wrong registration and authentication challenge, combined origin+RP mismatch (not independent cases), tampered browser signature, expired challenge, and repeated positive counter (when reported) rejected. Virtual authenticator reports UV=false in a separate assertion; actual signed flag inspected and verification rejected.
- Opt-in E2E test **1/1 passed**, final run 0.656 s; full isolated TypeScript check passed; default invocation reports 1 skipped (not a failure). A deliberately interrupted pending CDP command rejected on socket close; cleanup still completed. No residual test profile or Chrome process found after cleanup.

This verifies browser WebAuthn API compatibility with the strictly pinned adapter and pure state-transition contract on one Chrome version, not a server transport or persistent enrollment flow: fixture calls adapter directly in Node, not an external HTTP credential endpoint. No Android/iOS device, real passkey provider/sync behavior, real human UV, NFC, proximity, actual authority, persistent registry, production migration, legal authorization or network-failure validation. Separate physical test requires opt-in and approved controlled environment; do not use a virtual authenticator for real identity.


## Integrated attendance and no-phone fallback (follow-up, 23 Dec 2026)

The same opt-in browser test now calls the real locked QA passkey verifier and attendance domain using a fresh browser assertion and a disposable PGlite database with the actual migrations. The synthetic fixture extends only its own attendance source constraint; production migrations and routes remain unchanged. The verified candidate key is seeded by test authority **after** a separate possession assertion, not an implemented production enrollment route. Rendezvous and challenge transitions are invoked in process, not by camera/QR scan. The DB closes in finally even on setup/test failure; no real credential, external database or biometric template.

Observed Chrome 159.0.8154.112: **1/1 opt-in passed** (4.01s total with existing pure contract checks). Browser AbortController cancellation returns AbortError and no receipt. Unconfirmed issuance/consumption, wrong subject/employee/credential, repeated consumption and a fresh valid signature after its own challenge expiry are rejected without changing marks, audit or credential counter. A valid browser assertion writes exactly one passkey event and corresponding receipt/audit, with persisted counter matching the signed authenticator bytes; same authorized receipt is recovered through the actual domain and QA receipt reader. A second synthetic employee without a personal phone uses the actual terminal attendance handler, with separately injected fictional code verifier, at the same trusted fixture terminal. Wrong selection and missing confirmation are denied; the code retry returns the same receipt. Each employee cannot recover the other's receipt. Actual Gerencia reconciles two active people, two entries, no out/breaks. This is a browser-generated signature to SQL integration test, not a physical phone, shared-screen reset, cross-device scan, hardware/NFC, production credential provider, or actual two-person pilot. The test execution remains opt-in: no new default-test count.
