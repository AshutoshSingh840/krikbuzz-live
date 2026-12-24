# Local rewrite verification

## Candidate

- Candidate: React, Express and PostgreSQL, verified locally before the initial release commit.
- Runtime used: Node.js 24.19.0 on macOS arm64, system Google Chrome through Playwright (managed Chromium was not installed). Tests use disposable loopback PostgreSQL, mock AI providers and injected push senders.
- Local verification used a fresh PostgreSQL database. It did not import SQLite data or exercise a public deployment.

## Completed checks

| Check | Result |
| --- | --- |
| `npm run build` | Passed: strict API compile and React/Vite production build |
| `npm run check:tests` | Passed |
| Disposable database runner, deliberately failing child | Correctly returned exit 1 after database teardown |
| Disposable database runner, passing store suite | 2 passed, zero failures/skips, exit 0 |
| `git diff --check` | Passed |
| Full local suite with `CI=1` | 88 passed, zero failures, skips or cancellations (13 suites) |
| React browser acceptance | Five scenarios passed, including 320px account/prediction/chat/Ask, auth/admin/logout, keyboard/photo/logout retry, panel Retry, actual service-worker offline reload and duplicate-free recovery |
| Compiled production server | Started with plain Node from a separate working directory; served React assets and service worker, seeded the demo, streamed a timed ball and shut down cleanly |
| PostgreSQL concurrency and restart | Gap-free committed deliveries, rollback, migration integrity, prediction/chat races and durable sessions/state passed |
| Permanent harness/build regressions | Passing/failing child exit codes, emitted service-worker tokens and 200-ball REST default replay cap passed |
| 50-client local fan-out | All 50 clients ordered and complete; 10 reconnected without gaps or duplicates. Live latency p50 4.6 ms, p95 7.7 ms, maximum 8.9 ms |
| 150 missed deliveries | Replayed in order, then transitioned to live; measured 6 ms locally |
| Independent final review | No blockers found in API/auth/realtime/push/store/migrations and deployment files; separate no-emit typechecks passed. Reviewer did not run tests or Docker |
| Pattern-based disclosure scan and Markdown links | Passed: 93 working files, 13 historical commits and eight Markdown documents; pattern-based only, not a manual disclosure audit |

The complete acceptance run used a stable built frontend and disposable PostgreSQL with `CI=1`, so missing browser/build artifacts could not silently skip checks. Console evidence reported 88/88 in about 6.1 seconds. A deliberate failing-child probe also verified that the PostgreSQL wrapper returns a nonzero status after teardown. The emitted-worker regression caught the unresolved-placeholder bug before the final passing build.

The latency numbers are loopback harness measurements from just before a test-triggered commit to client receipt, not public network or hosted end-to-end acceptance. Deliberately disconnected clients are checked for complete replay rather than counted as live latency samples. Earlier Bun/SQLite test counts do not establish correctness of this rewrite.

Rendered mobile (320px) and desktop screenshots were inspected separately. No horizontal overflow was observed at 320px. The desktop retains the scoreboard/prediction column beside the tabbed feed. Independent final source review found no blockers. The reviewer used the default Bun-backed shell for no-emit typechecks, not a separate Node 24 runtime test; the actual Node 24 build and acceptance evidence is recorded above.

## Local scoreboard update

Before the scoreboard commit, the scoreboard and local CI workflow changes were verified together on Node.js 24.19.0 in an isolated macOS checkout. The production build and CI-mode `npm run test:local` passed: **92 tests, 13 suites, no failures or skips**. The guarded runner used disposable loopback PostgreSQL. The scorecard tests covered extras, batting and bowling figures, persistence across restarts, deliveries outside the feed window, and round rollover. The browser test exercised keyboard disclosure, retry, innings switching, chase and result updates, and layout at 320px and desktop widths. Both views were also rendered in Google Chrome and inspected.

This validates the local test command used by the revised workflow. No hosted Actions run or Docker image build was performed for these changes.

## Remaining release checks

Docker execution was not part of the local verification. The GitHub Actions workflow includes a Docker build step; check the workflow for the release commit separately. Public HTTPS/WSS, a real AI provider, physical microphone, real push delivery and hosted load/offline acceptance remain unverified. Screen-reader and competition submission are deferred by request. See [TASKS.txt](../TASKS.txt).

## Operational limits

- Run exactly one API/simulator replica. No Redis or distributed fan-out is included.
- Behind a trusted proxy, configure the exact immediate peer IPs and ensure it overwrites `X-Real-IP`; otherwise per-client limits intentionally key on the proxy address.
- Four concurrent Argon2 operations can consume approximately 256 MB for password hashing alone; size the host accordingly.
- Wicket push is best-effort, not a durable outbox. The persistent watermark suppresses duplicates but a crash after reservation can lose a notification. Real delivery has not been tested.
- The supplied Compose file starts the local PostgreSQL database. The Node app is run separately as described in the README.
- The release commit contains the new application, schema and tests. Legacy runtime files and data are excluded.
