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

## Pending browser gate
Local Chromium launcher points to absent binary; connected cloud browser could not reach the isolated local HTTP server (connection refused). No rendered viewport, browser service worker registration, PWA installation, keyboard traversal, visual accessibility, real offline reload or mobile performance claim. scripts/browser-qa.mjs is a reproducible test for local isolated Chromium: start built app on 127.0.0.1:4403, run node scripts/browser-qa.mjs on baseline and node scripts/browser-qa.mjs --after on new version; it checks 1440/768/390px widths, landmarks, accessible button names, focus, cache contents, offline fallback and recovery; reports timings/bytes. The script was attempted but did not execute browser scenarios because the binary is missing. Also test physical mobile/desktop, screen reader, installability and meaningful real performance samples before acceptance. BO-46 remains partial; BO-47 release gate stays open.
