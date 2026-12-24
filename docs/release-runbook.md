# React / Express / PostgreSQL release runbook

## Local and CI gates

Use Node.js 24. Run `npm ci`, `npm run build`, `npm run test:local` and `npm run check:release` after setting up a Playwright Chromium executable where needed. The guarded suite uses an embedded PostgreSQL instance bound to loopback. Do not substitute a Docker service for the guarded suite: PostgreSQL reports the service's bridge address even if the client connects through a loopback port.

CI also runs `docker build -t krikbuzz-live:ci .` then `bash test-run/docker-smoke.sh`. The smoke starts the image with its production entry point, an isolated PostgreSQL container, a one-use password, and a random loopback-only app port. It waits for container health, checks the built React bundle, and receives a new live delivery over WebSocket with one client. This smoke does not measure latency or replace the hosted 50-client test. No host database or AI credentials are used. The smoke requires Docker with Compose v2 and should run against the runner's own Docker daemon or a disposable local Docker context. The production image can connect to its Compose database on the private network; the loopback guard is specific to the test suite and remains unchanged.

## Hosted setup

1. Use one long-running Express process and a dedicated PostgreSQL database with a durable volume or managed backups. Configure `DATABASE_URL` as a private deploy secret. Startup applies versioned migrations. A new database defaults to 20 overs per side. Keep the existing `MAX_OVERS` when reusing a database; use a separate fresh database to switch from a 5-over demo to 20 without altering old data. Do not set `REDIS_URL`, enable extra API replicas, or point it at the legacy SQLite preview.
2. Use the included Docker image to serve HTTP and `/ws`; expose the platform port and health-check `/api/health`. Terminate TLS at a proxy that supports WebSocket upgrades. Set `PUBLIC_ORIGIN` to the exact public HTTPS frontend origin. Only populate `TRUSTED_PROXY_IPS` if the trusted immediate proxy overwrites `X-Real-IP` from a validated address.
3. If using Vercel for the React frontend, build it with Vite using `VITE_API_ORIGIN` set to the public HTTPS URL of the long-running API. Deploy `apps/web/dist`. On Express set `PUBLIC_ORIGIN` to the Vercel site's exact HTTPS origin for API CORS and WebSocket validation. Keep the simulator on the backend host. Do not copy server secrets into `VITE_*` settings.
4. Configure admin, AI and wicket alerts via private environment variables where enabled. Verify real moderation in staging before public use. Rules-only mode does not establish real moderation coverage.
5. After deployment, verify `/api/health` and direct browser load at 320px and desktop. In two independent browser profiles, use synthetic staging accounts to cover signup, login, role restrictions (fan cannot simulate), predictions and settlement, chat, grounded Ask, logout, and ordered recovery after disconnect. Verify the simulator advances at the configured cadence and only one instance is running. Avoid public test posts or account changes without approval.
6. Check hosted offline reload, real VAPID delivery and physical dictation where required. Screen-reader walkthrough and final submission are deferred at the user's request.

## Live AI acceptance

With provider authorization and `LLM_BASE_URL`, `LLM_MODEL` and `LLM_API_KEY` injected privately, run `node --import tsx test-run/provider-probe.ts --authorized-provider`. It sends at most six fixed synthetic requests via the production adapter to the approved HTTPS endpoint. It checks selection of factual commentary, Ask intent and explicit refusal, allow/block moderation and selection of three distinct supplied highlights. The probe does not read the database, log credentials or post chat. Do not paste keys into a shell command, issue, or chat.

Then confirm integration on an approved staging instance: look for `commentarySource: 'ai'` and an AI `summary` with three distinct highlights; compare Ask answers against the match ledger, including a rephrased run-rate question and an unsupported historical question. From a synthetic fan account confirm benign chat posts and a model-moderated targeted insult returns 422 without being stored. Record the provider/model, date and outcomes without any credentials or real chat transcripts. The adapter probe alone does not close RELEASE-02.

## Hosted 50-client acceptance

Only run this against an authorized HTTPS/WSS deployment with simulation running. Set `API_ORIGIN`, `FRONTEND_ORIGIN` (same as API for a single-origin deployment) and a measured `CLOCK_UNCERTAINTY_MS` in the test shell, then run:

```sh
node test-run/realtime-probe.ts --authorized-50 "$API_ORIGIN" "$FRONTEND_ORIGIN" "$CLOCK_UNCERTAINTY_MS"
```

The probe keeps at most 50 client connections open and sends no WebSocket messages or mutations. All 50 receive five common live deliveries, ten disconnect across at least three deliveries and replay them before `ready`, and all 50 receive five more common live deliveries. Sequences must be contiguous and replay, including the connection handshake, must take less than one second per returning socket. See [RESULTS.md](../test-run/RESULTS.md) for local evidence.

For the live end-to-end gate, record a defensible bound on the absolute host/client wall-clock offset and timestamp uncertainty for the test window, for example from both machines' NTP synchronization and error estimates. The probe checks every live sample from server `createdAt` (during delivery creation before commit) to client receipt; observed age plus that bound must be under 1000 ms. Without a measured bound, omit the final argument: ordering and replay are still checked, but the probe exits 2 and leaves end-to-end latency unverified. Clock estimates are not substituted by inter-client arrival spread. Include the client region and both observed and uncertainty-adjusted latency in the release evidence.

## Data and rollback

The branch migrates the PostgreSQL schema, not legacy SQLite data. Do not reuse the old SQLite data path or assume browser-local account photos will transfer to new account IDs or origins. If existing accounts or histories need to be retained, design and validate a separate data migration before switching production. Keep the current deployed version intact until the replacement passes its gates. Do not roll back against a database with incompatible applied migrations without a tested restore plan.
