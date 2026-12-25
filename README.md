# Krikbuzz Live

A mobile-first cricket match centre built for India AI Open Round 2. Follow a simulated India–Australia match ball by ball, open both innings’ scorecards, predict the next over, chat, and ask questions answered from match data. The `demo` match loops with **five overs per side** and a **2.6-second delivery interval** by default while the server is running.

**Try it:** [Public staging demo](https://krikbuzz-five-staging.vercel.app/) · [Published release source (`41616ac`)](https://github.com/AshutoshSingh840/krikbuzz-live/commit/41616ac3a85270d10c31e3a0c8bb569a647c5533) · [Architecture](ARCHITECTURE.md)

The public demo uses an earlier, rules-only backend. The release source adds capped AI and the local top-scorer Ask fallback; that backend has not been deployed to staging. The separate **Crease sweep** animation for Match details is local-only and is not part of this release source or public staging.

## Tech stack

| Layer | Technology |
| --- | --- |
| Web | React 19, TypeScript 5.9, Vite 7, plain CSS, service worker |
| API and simulator | Node.js 24, Express 5, TypeScript; Argon2 password hashing and Bearer sessions |
| Realtime | Native browser WebSocket and `ws` on one API process |
| Data | PostgreSQL 18 via `pg`, with versioned SQL migrations |
| Optional inference | Cloudflare Workers AI, IBM Granite `@cf/ibm-granite/granite-4.0-h-micro` |
| Testing and hosting | Node test runner, Playwright/Chromium, GitHub Actions, Docker; Vercel Hobby frontend, Render Free API and managed PostgreSQL for staging |

## Run locally

Install Node.js 24 (the CI version is in [`.node-version`](.node-version)), npm, and Docker with Compose v2. Alternatively, use your own **dedicated local PostgreSQL 18** database and skip the Compose command. From the project root:

```sh
npm ci
cp .env.example .env
docker compose up -d --wait postgres
npm run build
npm start
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). Express serves the built React app, API and WebSocket from the same origin. `curl -fsS http://127.0.0.1:3000/api/health` should return `{"status":"ok"}`. On first start the API applies the SQL migrations and seeds nine rules-commentary deliveries, then starts the simulator. Later starts continue from the saved match. This release does not import old SQLite accounts, sessions or match data.

If you use a native PostgreSQL instance or port 5432 is occupied, point `DATABASE_URL` at your dedicated local database and make sure the database port matches. Stop the app with `Ctrl+C`. `docker compose stop postgres` stops the local Compose database without deleting its volume.

For hot reload, start the same database, run `npm run dev:api` and `npm run dev` in separate terminals, and open [http://127.0.0.1:5173](http://127.0.0.1:5173). Keep the API on port 3000; Vite proxies `/api` and `/ws` there. Leave `PUBLIC_ORIGIN` and `VITE_API_ORIGIN` unset for this setup. Use the production build to test offline reload.

### Environment variables

Copy the tracked [API `.env.example`](.env.example) into a private `.env`. The sample database settings are for the included loopback Compose database only. Real secrets belong in the server environment, never in Git, logs or `VITE_*` variables. The separate [web `.env.example`](apps/web/.env.example) shows the only frontend setting.

| Variables | Default and purpose |
| --- | --- |
| `DATABASE_URL` | Required. Dedicated PostgreSQL connection; the template matches local Compose. |
| `HOST`, `PORT` | `127.0.0.1`, `3000` locally. Use the platform bind address and port for containers/hosting. |
| `BALL_INTERVAL_MS`, `MAX_OVERS` | `2600` ms (allowed 500–3000), `5` overs (allowed 1–50). The database pins the format at initialization. Use `MAX_OVERS=20` for an existing 20-over database, or a fresh database to change format. |
| `PUBLIC_ORIGIN`, `VITE_API_ORIGIN` | Unset for same-origin use. With split hosting, set the former on the API to the exact frontend origin and the latter at web build time to the API origin. Use HTTPS and no trailing slash in `PUBLIC_ORIGIN`. |
| `TRUSTED_PROXY_IPS` | Unset by default. Set only to the exact immediate proxies that overwrite `X-Real-IP` from a validated client address. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Both unset by default. Set both privately to bootstrap an admin; see below. |
| `LLM_MODE`, `LLM_REQUIRE_MODERATION` | `off`, `0`. Off mode has a limited local chat filter. Setting moderation to `1` requires a model verdict for otherwise unblocked messages. `capped` mode always requires model moderation and boots disarmed. |
| `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY` | Unset. Not needed for local setup or tests. Follow the [capped AI runbook](docs/judging-ai.md) before any live use. |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | All unset by default. Set all three for optional wicket alerts; generate a key pair with `npm exec -- web-push generate-vapid-keys`. Keep the private key server-side; use a `mailto:` or public HTTPS subject and HTTPS outside localhost. |

### Test logins

There are **no pre-seeded fan or admin passwords** in a default install and no shared staging admin credentials are provided. The first startup seeds match data, not user accounts.

| Role | How to test on a local disposable instance |
| --- | --- |
| Guest | No login. Watch scores and commentary, open **Full scorecard**, and ask **Who has the most runs?** in the release build. |
| Fan | Choose **Sign in → Create account**. Use a synthetic email such as `fan@krikbuzz.test`, a display name and a local-only password of 8–128 characters. Signup signs you in immediately; sign out and use the same email and password to test login. Use a second account in a separate browser profile to try live chat. No email verification is required. |
| Admin | Before startup, set `ADMIN_EMAIL` to a different unused synthetic address such as `admin@krikbuzz.test` and `ADMIN_PASSWORD` to a local-only password of 12–128 characters. Restart and use **Sign in** with those values. **Bowl next ball** should appear and add one delivery. A fan calling the same route gets HTTP 403. Public signup never grants admin. |

## Feature status

| Brief | Status in the release source |
| --- | --- |
| **M1: Auth and roles** | Signup, login, logout, persistent sessions and server-enforced fan/admin access tested locally. |
| **M2: Live feed and scoring** | Persistent, sequenced deliveries, legal-ball overs, run rate and both innings’ scorecards tested locally. Wides/no-balls do not advance the legal count. The simulator loops at the configured cadence while the API is running; free hosting can sleep. |
| **M3: Real-time and reconnect** | All 50 local clients received 40 deliveries in order; 10 reconnected without gaps or duplicates. Local fan-out p95 was 8.3 ms. The brief requires **every ball to all 50 clients within one second on the live link**; that hosted test is still open. |
| **M4: Predictions** | One pick per fan per over, locked on the first delivery even if illegal. Exact bucket earns 10 points; adjacent earns 3; other picks earn 0. Overs that never begin are voided. Live leaderboard tested locally. |
| **M5: Chat** | Stored chat and live broadcasts; 5 attempts per user per 10 seconds, then HTTP 429. Local/model blocks return 422. When a verdict is required but unavailable the API returns 503 without storing or broadcasting the message. Model moderation was tested locally with fixtures; staging is rules-only. |
| **M6: Commentary and Ask** | Every ball has a rules line immediately. The optional model selects from factual lines after the score is published; a capped window cannot guarantee AI on every ball. Known Ask questions query stored data without inference; model-routed Ask only accepts known labels and declines unsupported results. Live Granite and public AI remain unverified. |
| **M7: Mobile and accessibility** | Responsive layout, loading/empty/error states, keyboard coverage and basic announcements tested locally in Chromium. A walkthrough with a real screen reader is pending. |
| **G1 / G2: Optional** | Two-instance Redis fan-out is not implemented in this release. Three innings highlights work in rules mode and were tested with a mock model; no live Granite verification. |
| **Bonuses** | Offline reload shows the last saved scoreboard, with local Chromium coverage. Wicket push and browser voice Ask (also voice chat) are implemented; VAPID/permission, microphone, and hosted checks are listed in the [device checklist](test-run/device-checklist.md). |

Open **Match details** for the Wankhede Stadium venue guide, the toss and start time in IST after the first ball. **Team squads** shows the playing XIs; **Full scorecard** shows batting, bowling, extras, partnerships and fall of wickets. New wickets show recorded dismissal details; older balls do not infer missing details. The match award uses one point per batting run and 20 per bowler-credited wicket; ties favour wickets, then name and team code. Live fours, sixes and wickets play Fielder Chase, Big Six and flying bails respectively; replay and reduced-motion mode skip them. The header remembers the light/dark choice locally; supported browsers play the ink-blot transition with motion enabled. See the [demo walkthrough](docs/walkthrough.md).

## Required API and WebSocket contract

Route spellings below are from Round 2 §4. Substitute `demo` for `:id` or `<id>`; no other match ID is served. JSON bodies use `Content-Type: application/json`. Signed-in routes use `Authorization: Bearer <token>`.

| Request | Payload and response |
| --- | --- |
| `GET /api/health` | `{ "status": "ok" }` when the database is reachable; otherwise 503. |
| `POST /api/auth/signup` | `{ "email": "…", "password": "…", "name": "…" }` → 201 with `{ token, user }`. |
| `POST /api/auth/login` | `{ "email": "…", "password": "…" }` → 200 with `{ token, user }`. |
| `GET /api/matches` | `{ matches }` with the current score, sequence, next prediction window and fixture details. |
| `GET /api/matches/:id/balls?since=<seq>` | Ordered `{ balls, lastSeq }` with `seq` strictly greater than `since`. See pagination note below. |
| `/ws?matchId=<id>&since=<seq>` | Read-only WebSocket upgrade. Each ball has `"type": "ball"` and an increasing integer `seq`. Replay precedes `ready` and new live balls. Other events: `chat`, `leaderboard`, `commentary`, `summary`. |
| `POST /api/matches/:id/predictions` | Signed in. `{ "innings": 1, "over": 0, "bucket": "0–5" }` → 201 with `{ prediction }`. Use the current window from `GET /api/matches`, a zero-based `over`, and `0–5`, `6–10` or `11+`. |
| `GET /api/matches/:id/leaderboard` | `{ leaderboard }` for the current demo round. |
| `POST /api/matches/:id/chat` | Signed in. `{ "text": "…" }` → 201 with `{ message }` on acceptance. |
| `POST /api/matches/:id/ask` | Public. `{ "question": "…" }` → `{ answer }`; try `Who has the most runs?`. |
| `POST /api/matches/:id/simulate` | Admin only. Commit and publish one delivery; returns `{ ball }`. |

**HTTP replay difference from the brief:** §4.4 says to return every ball after `seq`. The current REST handler returns **up to 200 per call by default** (`limit=1`–`1000` supported) and supplies `lastSeq` for fetching the next page. A caller expecting the entire backlog in one response will see only the first page. WebSocket catch-up streams the full backlog in order before going live. Omitting `since` on HTTP returns a recent tail.

Other implemented routes: `POST /api/auth/logout`, `GET /api/matches/:id/scorecard`, `GET /api/matches/:id/chat`, `GET /api/push/key`, `POST /api/push/subscribe`, and `POST /api/push/unsubscribe`.

### Exact AI identifiers

Round 2 §4 specifies routes, not model function-tool names. The implementation uses constrained text labels, not a provider function-calling interface. The exact Ask labels in [`ai.ts`](apps/api/src/ai.ts) are:

```text
top_scorer, score, run_rate, target, last_ball, wickets, boundaries, result, recent_summary, unsupported
```

The internal budget features are `commentary`, `ask`, `moderation`, and `highlights`. Commentary accepts `A` or `B`; moderation accepts `ALLOW` or `BLOCK`; highlights accept three distinct 1-based candidate indexes. These are internal interfaces, not extra HTTP endpoints. The private operator CLI (`node apps/api/dist/manage-ai.js --help`) has four commands: `provision`, `arm`, `pause`, and `status`.

## AI usage log

**Development:** Aki assisted with design, implementation, debugging, test preparation, code review and documentation. Automated checks and the operator’s isolated test output are the evidence for the claims below; development prompt/token totals were not measured.

| Application run | What was used and verified |
| --- | --- |
| Default checkout and public staging | No application inference by default. Staging uses an older rules-only backend; local Ask and rules commentary in this release need no token. |
| 25 Dec 2026: release acceptance | Production build and 145 local tests (18 Chromium scenarios) passed with mock/loopback providers and no live inference. Tests cover score-before-commentary, grounded Ask/refusals, moderation, and the durable request cap. See [test results](test-run/RESULTS.md). |
| 25 Dec 2026: Granite rehearsal | Separate synthetic harness: 17 simulated attempts in-process and 17 requests to a loopback HTTP fixture in its wire run. Zero external inference POSTs; actual Granite auth, response quality, latency, neuron usage and charges remain unverified. |
| 25 Dec 2026: earlier Groq test | A separate, operator-reported Free-plan run used `qwen/qwen3.8-27b` on the prior `8e8b6a0` backend: 17 synthetic requests, no retries, slowest recorded response 2,331 ms. This does not verify Granite, the capped release or the public demo. |

The optional Granite window reserves quota in PostgreSQL before sending any request. Reservations record feature, time and units, not prompts. Reserved units are an admission estimate, not provider billing or measured quota. The model gets ball facts/candidates, or the submitted question/chat text for routing/moderation; no account names, credentials or session tokens are attached. User-entered text can still contain personal data. Keep AI off unless the quota and data-handling checks in the [judging runbook](docs/judging-ai.md) pass.

## Verify and deploy

After `npm ci`, run with Node.js 24:

```sh
npm run build
npx playwright install chromium
npm run test:local -- --test-concurrency=2 'tests/modern/*.test.ts'
npm run check:release
```

Use `QA_CHROME_PATH` instead of downloading Chromium if a compatible Chrome executable is installed. `test:local` runs as an unprivileged user and creates its own disposable loopback PostgreSQL instance; it does not use the Compose database or `.env`. If supplying `DATABASE_TEST_URL` to `npm test`, use only a dedicated local PostgreSQL database whose name contains `test`; the harness creates isolated schemas. `check:release` is a pattern and local-link check, not clearance of reported scanner findings.

The published release’s [GitHub Actions workflow run](https://github.com/AshutoshSingh840/krikbuzz-live/actions/runs/51773485247) passed; the separate [GitGuardian check](https://github.com/AshutoshSingh840/krikbuzz-live/runs/160056206824) failed and remains open. Before submission, close the hosted load/replay, device, applicable live AI and free-host uptime gates. See the [release runbook](docs/release-runbook.md), [task list](TASKS.txt), and [submission handoff](docs/submission.md).
