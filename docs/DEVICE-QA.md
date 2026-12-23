# BO-18 · private physical-device acceptance matrix

**Status: BLOCKED / not executed.** No physical PC/Android camera or participant is available to the autonomous lab. The Brown’s Operations repository contains only a simulated terminal and consent/1:1 policy contracts, not a deployed biometric engine. Do not represent HTTP, jsdom, PGlite or synthetic proof tests as camera accuracy.

## Prerequisites and stop conditions

1. Select an approved private lab deployment, a licensed and independently reviewed 1:1 provider, presentation-attack/liveness controls, secure enrollment/delete procedure and validated consent notice.
2. A human must have actual PC webcam and Android phone, grant permission intentionally, select a camera if multiple exist, and volunteer for each test. Obtain explicit consent; non-biometric alternatives must remain accessible. No unattended facial scanning or gallery search.
3. Only use consenting volunteers, controlled lighting and fictional attendance identity/test records. Never photograph others covertly; never upload or publish face samples, vectors, photos, raw video or identifying logs. Store only aggregate results or random test codes. No official attendance, payroll or access-door action.
4. Stop on permission rejection, unverified provider provenance/PAD, unapproved data flow, identity mismatch or retention failure. Continue alternative and synthetic QA without activating biometric capture.

## PC and Android checklist

| Case | Physical scenario | Expected evidence (not yet observed) |
|---|---|---|
| D01 | Start and deny camera | Clear denial; alternate QR/code tabs immediately usable |
| D02 | Allow/select camera, multiple PC webcams | Actual selected video feed; switch without leaked stream |
| D03 | Consented enrollment | Provider reports scoped reference, no frames or templates in common DB |
| D04 | 1:1 verification, controlled light | Correct selected-person match, latency recorded; no automatic event |
| D05 | Multiple distances and angles | Record attempts and success/failure; no passive recognition |
| D06 | Lower lighting / glasses | Fail clearly or match; fallback always available |
| D07 | A second consenting volunteer chooses wrong profile | Reject, no persistent mark; report false acceptance counts with denominator |
| D08 | Participant's own printed/displayed photo | PAD requires successful defense; no bypass/manual override |
| D09 | Consent withdrawal during verification | Fail closed; previously returned proof invalidated before confirmation |
| D10 | Cancel after verification / timeout | No event; reset clears selected identity and camera/credential state |
| D11 | Verified QR credential using actual reader | Explicit confirmation; receipt once, replay not another event |
| D12 | Profile + private personal code | Wrong credential rejects, valid credential requires confirmation, rate limit |
| D13 | Network interruption/reconnect | No fabricated success; same idempotency key recovers accepted receipt |
| D14 | End-to-end delete/revoke | Provider deletion/revocation confirmed and re-verification rejected |
| D15 | Accessibility and portrait layout | Labels, visible state, large touch targets, no blocked alternative |

## Primary single-participant exploratory run

20 attempts: 5 normal-light/front-facing, 3 distance variants, 3 lower-light, 3 angles, 2 with/without glasses, 2 cancel-after-verification and 2 own-photo PAD attempts. The exploratory latency target in controlled lighting is under five seconds, not a certified biometric threshold. One participant cannot establish discrimination between people; at least one additional consenting volunteer and independent provider evaluation are required before any pilot claim.

For each scenario record test ID, device type/OS/browser, camera count, consent state, credential method, elapsed milliseconds, expected/observed result, receipt/no-receipt and error category (no images, token values, employee IDs, descriptors or names). Summarize successes and failures with denominators per device and method; do not calculate accuracy from simulated results.

## Existing QA and dependencies

- BO-13: simulated `/totem`, HTTP 200, QR text/keypad and confirmation/reset; no physical camera.
- BO-17: synthetic one-to-one proof contract, consent expiration/revocation, independent alternatives; explicitly no real engine.
- BO-08: real identity provider, isolated live PostgreSQL, security review and real restore remain open.
- BO-19 may validate synthetic E2E scenarios independently; it must retain BO-18 as a physical release blocker.
