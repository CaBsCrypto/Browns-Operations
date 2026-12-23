# BO-46 — PWA, accessibility and performance laboratory

## Implemented
Install manifest and icon, generic offline page, browser service worker restricted to four public demo navigations with no query string; caches only offline.html, no protected route, API, credentials, records, page responses, writes, remote workers, push or sync. Offline status is announced; no operation is represented as saved. Skip link and focusable main landmarks, visible link/input/button focus, 44px minimum button height, reduced-motion styling. Existing responsive layouts preserved. React component uses stable external-store subscription and no tracking.

## Evidence 23 Dec 2026
Built production Next.js locally before (BO-45) and after; three warmed local curl requests per route, uncompressed HTML response bytes and median time to first byte, not real browser navigation performance. Same port/host; no deployment.

| route | bytes before | bytes after | median TTFB before (ms) | after (ms) |
|---|---:|---:|---:|---:|
| / | 11025 | 11707 | 1.70 | 3.21 |
| /totem | 7902 | 8584 | 2.17 | 2.98 |
| /crm | 10741 | 11423 | 2.90 | 2.91 |
| /management | 21143 | 21878 | 2.62 | 2.11 |

Static build disk usage (du -sk): 676 → 692 KiB. Small payload increase expected from shell/metadata; no speed improvement claimed. Timing is a local small-sample sanity check and not representative of users. Manifest, worker and fallback all HTTP 200. Node VM tests verify cache restrictions/offline response; jsdom test verifies live-region online/offline changes; full regression/typecheck/build pass (252 tests).

## Browser evidence — follow-up 23 Dec 2026
Original script initially failed on a scrollbar width comparison and page-only CDP offline simulation. Reviewed test fix uses document clientWidth and an optional `--owned-server` runner that owns only its own loopback Next process, rejects occupied ports, stops/restarts it to prove transport failure and cleans up. Test code 3b9c4ac7d9592dbd6f9e40f9806fc77473fb5e3f. The GitHub Actions example is still inert; no remote workflow was created.

Official Chrome for Testing headless shell 159.0.8154.112 executed strict QA at 5c3469218fd73f8ab5ce537162b5d97164ee32b9: four routes at 1440, 768 and 390 CSS px, 12/12 checks passed; no horizontal overflow, one main landmark, named buttons, keyboard skip link, protected API 503, only generic offline cache, offline fallback explicitly says no operation saved; reconnect restores snapshot. Occupied-port test exits nonzero without stopping the unrelated server. Actual CDP mouse click in opt-in dev at 390×844 loads the management SQL fixture over HTTP 200. Production mode hides this action and returns 503.

Single-run local navigation min/median/max on exact pre-BO46 parent 1c661b35f11f5e65e9af9ed2d5418d81620562db: 39/45/128ms; updated: 30/35/82ms. Script transfer range 140303–153309 versus 143602–156667 bytes. These small samples and synthetic data are not evidence of a speed improvement.

Reproduce after locked dependencies and local build with `CHROMIUM=/path/to/chrome-headless-shell node scripts/browser-qa.mjs --after --owned-server`. For baseline use the same harness without --after. Use only isolated localhost, no live customer data. Physical phone/desktop, PWA installation, assistive technology and repeated representative performance measurements are still outstanding. BO-46 partial; release NO-GO.
