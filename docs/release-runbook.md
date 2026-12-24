# React / Express / PostgreSQL release runbook

## Local gate

Use Node.js 24. Run `npm ci`, `npm run build` and `npm run test:local` after setting up a Playwright Chromium executable where needed. Check `TASKS.txt` for release gates that cannot be established locally.

## Hosted setup

1. Use one long-running Express process and a dedicated PostgreSQL database with a durable volume or managed backups. Configure `DATABASE_URL` as a private deploy secret. Startup applies versioned migrations. Do not set `REDIS_URL`, enable extra API replicas, or point it at the legacy SQLite preview.
2. Use the included Docker image to serve HTTP and `/ws`; expose the platform port and health-check `/api/health`. Terminate TLS at a proxy that supports WebSocket upgrades. Set `PUBLIC_ORIGIN` to the exact public HTTPS frontend origin. Only populate `TRUSTED_PROXY_IPS` if the trusted immediate proxy overwrites `X-Real-IP` from a validated address.
3. If using Vercel for the React frontend, build it with Vite using `VITE_API_ORIGIN` set to the public HTTPS URL of the long-running API. Deploy `apps/web/dist`. On Express set `PUBLIC_ORIGIN` to the Vercel site's exact HTTPS origin for API CORS and WebSocket validation. Keep the simulator on the backend host. Do not copy server secrets into `VITE_*` settings.
4. If enabling admin, AI or wicket alerts, set their complete configuration as private environment variables. Use the rules-based fallback without a provider for local testing only; verify real moderation separately before public use.
5. After deployment check health and two independent browser sessions, including signup/login, role restrictions, predictions, chat, Ask, score cadence, sign-out and reconnect. Run public 50-client testing only against an authorized target; record absolute latency separately from arrival spread.
6. Check hosted offline reload, real VAPID delivery and physical dictation where required. Screen-reader walkthrough and final submission are deferred at the user's request.

## Data and rollback

The branch migrates the PostgreSQL schema, not legacy SQLite data. Do not reuse the old SQLite data path or assume browser-local account photos will transfer to new account IDs or origins. If existing accounts or histories need to be retained, design and validate a separate data migration before switching production. Keep the current deployed version intact until the replacement passes its gates. Do not roll back against a database with incompatible applied migrations without a tested restore plan.
