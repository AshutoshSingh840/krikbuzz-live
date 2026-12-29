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

## Local dismissal details and live-score fixes

The production build and CI-mode local test run passed on Node.js 24.19.0: **98 tests in 13 suites, with no failures or skips**. Browser coverage at 320px verifies the batter, catcher and bowler in the live feed, batting row and fall of wickets. Guarded PostgreSQL tests cover all four dismissal types, replay, legacy wickets with no recorded type, and free-hit cancellation. Mock push alerts carry the recorded dismissal. Regression tests also cover delayed match refreshes, scorecard recovery without a new delivery, retry after a stale scorecard, and the one-wicket result. Local release checks passed; this candidate has not been deployed or tested in hosted CI.

The batting-table formatting follow-up passed the production build and **99 local tests in 13 suites**, with no failures or skips. The mobile browser test checks scorecard shorthand, full wording in the accessible row header, and two-decimal batting strike rate. Release checks passed in the release checkout; the isolated test copy’s release scan could not read its dependency-directory symlink as a file.

## Local squads, partnerships and match award

The production build and CI-mode `npm run test:local` passed on Node.js 24.19.0: **106 tests in 13 suites, with no failures or skips**. Guarded PostgreSQL tests cover the demo playing XIs, extras and strike changes in partnerships, all-out and final-ball edge cases, and the Player of the Match across live delivery, REST replay, restart, older records and round rollover. Playwright verified keyboard access, both innings’ partnerships, the award on the live result and its removal at rollover, and layout at 320px and desktop widths. Local release checks passed. No deployment, hosted CI, or real data or providers were used.

The not-out formatting follow-up passed the production build and all 11 browser scenarios. The tests check that the asterisk is adjacent to the batter’s name, the accessible name still says “not out”, and dismissed batting names and dismissal wording are unchanged.

## Remaining release checks

Docker execution was not part of local verification. The revised GitHub Actions workflow includes a Docker build and a startup smoke with disposable PostgreSQL; both need a green hosted run. Public HTTPS/WSS, a real AI provider, physical microphone, real push delivery and hosted load/offline acceptance remain unverified. Screen-reader and competition submission are deferred by request. See [TASKS.txt](../TASKS.txt).

## Operational limits

- Run exactly one API/simulator replica. No Redis or distributed fan-out is included.
- Behind a trusted proxy, configure the exact immediate peer IPs and ensure it overwrites `X-Real-IP`; otherwise per-client limits intentionally key on the proxy address.
- Four concurrent Argon2 operations can consume approximately 256 MB for password hashing alone; size the host accordingly.
- Wicket push is best-effort, not a durable outbox. The persistent watermark suppresses duplicates but a crash after reservation can lose a notification. Real delivery has not been tested.
- The supplied Compose file starts the local PostgreSQL database. The Node app is run separately as described in the README.
- The release commit contains the new application, schema and tests. Legacy runtime files and data are excluded.

## Local venue guide, toss and partnership ribbons

The production build and CI-mode `npm run test:local` passed on Node.js 24.19.0: **110 tests in 13 suites, with no failures or skips**. The loopback PostgreSQL tests verify pre-play toss metadata without a delivery sequence, first-delivery start time, replay, restart, legacy fallback and round rollover. Chrome verified the keyboard-accessible venue guide, pinned toss, timestamp in IST, both innings’ partnership details and proportional SVG segments, with no page overflow at 320px or desktop widths. Local preview used an isolated database and predefined deliveries. No deployment or hosted CI was run.

The over-label follow-up passed the production build and all 111 local tests. The new 320px Chrome test checks the opening wide and ball 0.6 remain in Over 1, commentary marks its completion, ball 1.1 belongs to Over 2, and the upcoming prediction never offers an over beyond the innings limit. Prediction timing and settlement are unchanged.

## Local release-gate implementation

On Node.js 24.19.0, the isolated production build passed and the final CI-mode suite passed **116 tests in 13 suites, with no failures or skips**, using Google Chrome and guarded loopback PostgreSQL. The plain-Node smoke CLI verified database health, the built React shell, the seeded demo and a new live delivery. The local 50-client probe checked 500 live samples and ten ordered reconnects with no gaps or duplicates, and regression tests confirmed failures for gaps, repeats and delivery ages of at least one second. The provider probe passed using a loopback API mock, and rejected a silent fallback in place of explicit refusal.

The Node 24 release check passed for eight Markdown documents and the pattern scan of 105 working files and two commits. Shell and YAML syntax checks passed. Docker is unavailable on the verification host, so the image build, container startup and GitHub Actions remain unverified. No public load test, deployment or real provider call was performed. See the [release runbook](../docs/release-runbook.md) for those gates.

## Local 20-over simulation

The production build and CI-mode suite passed on Node.js 24.19.0: **117 tests in 13 suites, no failures or skips**. The compiled server reported 20 overs per side with `MAX_OVERS` unset. A deterministic match verified that wides and no-balls do not advance the 120-legal-ball limit, that no pick opens for a 21st over, and that both scorecards reach 20.0 before the next round starts. The 2.6-second default interval and stored database format guard are unchanged. Existing previews and their databases were not altered.

## Local five-over default and free staging health check

The production build, guarded PostgreSQL and Chromium suite and release checks passed on Node.js 24.19.0: **121 tests in 13 suites, no failures or skips**. The compiled server defaults to five overs with `MAX_OVERS` unset. Both innings were tested through 30 legal balls, including extras, last-over prediction closure and the next round. The explicit 20-over override was also tested through both innings. Existing match data was not changed.

Mocked checks verified that the optional Cloudflare Worker targets only the configured Render HTTPS origin, makes one uncached read-only request per trigger, and rejects redirects, cold-start HTML and unhealthy responses. No hosted Worker, Render resource, public probe or Docker build was run for this change.

## Final local release candidate

The candidate is based on `9c7ed197a1032310f51c520167544d1aaeeb505b` and leaves the frontend source unchanged. On Node.js 24.19.0, the production build and CI-mode guarded suite passed: **145 tests in 13 suites, including 18 Chromium scenarios, with zero failures, cancellations or skips**. Test processes were restricted to loopback and used cached dependencies, disposable PostgreSQL, and synthetic data. The full run exercised both the default five-over and explicit 20-over formats. No live provider or hosted service was contacted.

- Compiled off-mode and disarmed capped-mode starts served the built web app and official rules deliveries. Capped moderation denied chat when no verdict was available. Known Ask, including “Who has the most runs?”, answered from the ledger without inference.
- PostgreSQL checks covered per-feature, rolling and total limits, unit accounting, contention, restart/disarm, expiry, same-day reprovision denial and durable pause. Concurrent reservation and loopback transport tests found no excess POSTs. The private compiled CLI was tested for provision, arm, status and permanent pause.
- All 50 local WebSocket clients received 40 deliveries in order; ten reconnected without gaps or duplicates. For the 40 continuously connected observers the measured delivery latency was 4.5 ms median, 8.3 ms p95, 9.8 ms maximum from before the test-triggered commit to receipt, on loopback. The separate release probe also checked 500 local live samples. A 150-ball replay completed in 6 ms locally. These timings are not public end-to-end results.
- Documentation links and the pattern-based working-tree/history scan passed. This did not independently disposition the historical GitGuardian fixture findings. The plain-Node smoke CLI ran locally; Docker was not installed on the verification host, so the final image and hosted CI were not exercised.

See the [submission handoff](../docs/submission.md) for unresolved live, device and uptime gates.
