# Krikbuzz Live

A mobile-first India–Australia cricket match centre. Follow the simulated match ball by ball, open **Full scorecard** for both innings as they are played, predict the next over, chat, and ask questions about the stored scorecard. New wickets show the dismissal type, credited bowler, and catcher or wicketkeeper where relevant. Older deliveries retain their recorded bowler without guessing the dismissal type.

The fixture header shows Wankhede Stadium, Mumbai, and the demo round’s start date and time in IST once the first delivery is recorded. Open **Match details** for the venue guide and toss. The toss is also pinned above ball-by-ball **Commentary**.

Open **Team squads** for both playing XIs, with captains and wicketkeepers marked. Bench and support staff are only listed when the fixture includes them. In the **Full scorecard**, partnership ribbons compare stands on the same scale within each innings. Each ribbon separates the two batters’ runs and extras, with exact runs and balls listed below. At the result, the demo awards Player of the Match using 1 point per run off the bat and 20 per bowler-credited wicket. Ties favour more wickets, then name and team code. No award is given if nobody scored off the bat or took a wicket.

Tap the sun or moon in the header to switch between light and dark. The app follows your device until you switch, then remembers your choice in this browser without signing in. Changing the visible palette plays an ink-blot reveal in supported browsers; with reduced motion it switches instantly. Older browsers without CSS `light-dark()` support keep the light appearance.

## Run locally

Use Node.js 24 and PostgreSQL 18 (or the included Docker Compose database). From the repository root:

```sh
npm ci
docker compose up -d --wait postgres
cp .env.example .env
npm run build
npm start
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). Express serves the built React frontend, REST API and WebSocket from the same origin. The app applies versioned SQL migrations to `DATABASE_URL` at startup and seeds a new demo match. Use a dedicated database; the rewrite does not import old SQLite accounts, passwords, matches, or sessions.

For frontend development, run `npm run dev:api` and `npm run dev` in separate terminals. Open [http://127.0.0.1:5173](http://127.0.0.1:5173). Vite proxies `/api` and `/ws` to the API at port 3000. Leave `PUBLIC_ORIGIN` unset for this setup.

## Architecture

| Location | Role |
| --- | --- |
| `apps/web/` | React + TypeScript/Vite UI, browser-local account photos, offline service worker, optional dictation and wicket alerts |
| `apps/api/src/` | Node.js/Express routes, authentication, cricket simulator, `ws` fan-out, AI integration and push sender |
| `apps/api/src/db/`, `db/migrations/` | `pg` connection pool, PostgreSQL queries and versioned schema |
| `tests/modern/` | Node integration, durability, live-load and browser tests |

A delivery, its sequence, innings state and prediction settlement commit together. Live sockets get the committed ball, while commentary enrichment and notification delivery run separately. Each WebSocket reconnect supplies its last seen sequence to replay only missing balls. Start **one** API replica with one simulator. Redis and multiple API replicas are out of scope for this migration.

The demo defaults to **5 overs per side**, with a delivery every 2.6 seconds. An innings ends earlier if the batting side is all out or reaches the chase target. Wides and no-balls add an extra without advancing the legal ball count. The first delivery of an over locks its predictions, even if it is illegal. Exact predictions earn 10 points and adjacent buckets earn 3. Predictions for overs that never start are voided.

## Optional configuration

- **Match length:** Set `MAX_OVERS` to override the default (1–50). The database records the format when it is initialized. To keep using a 20-over database, set `MAX_OVERS=20`. Use a fresh database to change formats; do not reset or relabel an existing database.
- **Accounts:** Public signup creates a fan and signs them in immediately. Email is an unverified login identifier. Set both `ADMIN_EMAIL` and `ADMIN_PASSWORD` privately to bootstrap an admin. Only an admin can trigger manual deliveries.
- **AI:** Defaults to `LLM_MODE=off`. In `capped` mode the server boots disarmed; a private, quota-checked Workers AI Granite window is required before it can send inference. Official scores and local Ask remain available even if inference is off. Required chat moderation fails closed; only chat text, not the account name or credentials, goes to the provider. See the [judging AI runbook](docs/judging-ai.md).
- **Wicket alerts:** Generate a VAPID pair with `npm exec -- web-push generate-vapid-keys`, then configure `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT` on the API. Keep the private key out of Git and use HTTPS outside localhost.

## API and WebSocket

JSON write requests use `Content-Type: application/json`. Signed-in routes use `Authorization: Bearer <token>`. `M` means `/api/matches/demo`.

| Request | Purpose |
| --- | --- |
| `GET /api/health`, `GET /api/matches` | Readiness and current score snapshot, including squads and the completed round’s award |
| `POST /api/auth/signup`, `/login`, `/logout` | Signup (`email`, `password`, `name`), login and session revocation |
| `GET M/scorecard` | Current match round: batting, bowling, extras, all batting partnerships and fall of wickets |
| `GET M/balls?since=0&limit=100` | Ordered deliveries after the given sequence; the final ball includes the award. Omit `since` for the most recent balls |
| `POST M/predictions`, `GET M/leaderboard` | Save a pick (`innings`, zero-based `over`, `bucket`) and read settled points |
| `GET M/chat`, `POST M/chat` | Read recent messages or send moderated `text` |
| `POST M/ask`, `POST M/simulate` | Ask a grounded `question` or advance the match as an admin |
| `/ws?matchId=demo&since=<seq>` | Read-only stream: ordered `ball`, then `ready`, plus `chat`, `leaderboard`, `commentary` and `summary` events |

## Verify and deploy

Run `npm run build`, then `npm run test:local` to start a disposable local PostgreSQL instance. For Chromium, install it with `npx playwright install chromium` or set `QA_CHROME_PATH` to an installed Chrome executable. Alternatively, set `DATABASE_TEST_URL` to a disposable local PostgreSQL database whose name contains `test` and run `npm test`; each integration test gets its own PostgreSQL schema. `npm run check:release` checks documentation links and scans working files and Git history for secret patterns; it does not replace a manual disclosure review.

For production, see [the release runbook](docs/release-runbook.md) and [the remaining task list](TASKS.txt). Migrate legacy SQLite data separately if you need to retain it.
