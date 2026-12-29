# Krikbuzz Live architecture

One Node.js API process owns the simulator and WebSocket hub. PostgreSQL is the source of truth for scoring, predictions, sessions and replay. The React app can be served by Express for local development or deployed as static assets with a separate API origin. See the [README](README.md) for setup and exact public routes.

## System diagram

```mermaid
flowchart LR
    Static["Static React build: Express locally / Vercel in staging"] -->|App shell and assets| Browser["Fan browser: React + service worker"]
    Browser -->|"HTTPS REST: snapshots, auth, picks, chat, Ask"| API["Express API"]
    Sim["Timer or authorized admin action"] -->|Queue one delivery| API
    API -->|"Commit score, seq and settlement; read snapshots"| PG[("PostgreSQL 18")]
    API -->|Publish after commit| Hub["In-process ws hub"]
    Hub -->|Read missed deliveries by seq| PG
    Hub -->|"WSS: replay, ready, then live events"| Browser
    Browser -->|Save latest public scoreboard| Cache[("Browser storage")]
    API -->|"Optional: reserve before inference"| PG
    API -.->|"Capped label/candidate selection"| AI["Cloudflare Workers AI / Granite"]
    API -.->|"Optional wicket notification"| Push["Browser push service"]
    Push -.->|Web Push| Browser
```

The API, simulator, AI adapter and `ws` hub run in the **same process**. HTTPS/WSS is used on the public deployment; loopback uses HTTP/WS. The dotted edges are optional. Public staging runs the release backend with AI off and rules-based commentary and chat filtering. [`apps/api/src/app.ts`](apps/api/src/app.ts) wires the process; the [Vite build](apps/web/vite.config.ts) bundles the client and emits the service worker.

## Live scoring and reconnect

1. **Commit one official ball.** Timer ticks and admin-triggered deliveries share a process queue. In PostgreSQL, `step()` locks the singleton `match_state` row `FOR UPDATE` and commits the next `seq`, innings and batter state, delivery, and any prediction settlement together. A failed transaction cannot consume a sequence. Predictions take a shared lock on that row and have a unique per-user/innings/over key, so a pick cannot slip past the first delivery. Scorecard reads use a repeatable-read snapshot of the current round.
2. **Broadcast after commit.** The hub serializes each live event once for fan-out. The ball contains the official score and a rules commentary line. Push and AI work happen separately. If enrichment succeeds, the server updates storage and sends a `commentary` event for the same `seq`, not a second `ball`. No model call is made per viewer.
3. **Replay before going live.** The browser reconnects with its last applied cursor at `/ws?matchId=demo&since=<seq>`. The hub reads `deliveries WHERE seq > cursor ORDER BY seq` in batches of 64. It checks the live watermark before sending `ready` and switching the socket to live mode, with no async gap between the check and the switch. The browser ignores duplicate balls and reconnects on a gap. A slow socket can be closed with code 1013 and reconnect from the last ball it applied; queues are bounded.
4. **Keep ball replay distinct from other updates.** Ball delivery is contiguous across match rounds. Chat and leaderboard can refresh from REST; they do not share the ball replay cursor. The browser keeps a limited feed and saves a recent public scoreboard snapshot. Offline reload shows cached scores, not a live or full historical scorecard. Live-only score animations do not play during replay or with reduced motion.

See [`store.ts`](apps/api/src/db/store.ts), [`realtime.ts`](apps/api/src/realtime.ts), [`useMatchCentre.ts`](apps/web/src/hooks/useMatchCentre.ts) and the [fan-out tests](tests/modern/fanout.test.ts).

## Data model

The app has a single match ID, `demo`. Each two-innings round gets new innings IDs; the ball sequence keeps increasing across rounds. The fixture, squads and venue are code-defined. `deliveries.innings` and `predictions.innings` identify innings logically, without SQL foreign keys; a prediction can target an innings before its first ball creates that row.

| Table | Keys and purpose |
| --- | --- |
| `match_state` | `id` PK (`demo`); configured `max_overs` and latest committed `seq`. The row doubles as the scoring/prediction lock. |
| `innings` | `id` PK; JSONB `state` and optional JSONB `summary`. A round pairs consecutive opening and chase innings. |
| `players` | PK (`innings`, `name`), FK to `innings`; batting runs and balls used for scoreboard and Ask aggregates. |
| `deliveries` | `seq` PK, indexed `innings`; JSON event payload, separate `commentary` and `source` (`rules` or `ai`). The full current-round scorecard derives batting, bowling, extras, partnerships and wickets from the ledger, not the browser’s rolling feed. |
| `users`, `sessions` | `users.id` PK and unique email, with Argon2 password hash and a `fan`/`admin` role. `sessions.token` PK stores a token digest; `user_id` FK and expiry support server-side authorization and revocation. |
| `predictions` | PK (`innings`, `over_no`, `user_id`), with FK to `users`; bucket and nullable points until settled. Leaderboard aggregates settled picks for the current round. |
| `messages`, `chat_attempts` | Messages use an identity `id`; both tables reference `users`. Only accepted messages are stored in `messages`; timestamped attempts enforce the per-user rate limit even across restarts within the rate window. |
| `push_subscriptions`, `push_state` | User-owned browser subscriptions; a `lastWicketSeq` watermark limits duplicate alerts. |
| `ai_instances`, `ai_windows`, `ai_window_controls`, `ai_reservations` | Boot IDs, time/endpoint/model and limits, arm/pause state, and per-attempt accounting. Controls reference the window and armed boot; reservations reference the window and contain feature, time and units, not prompts or replies. |
| `schema_migrations` | Version and checksum journal created by the startup migrator. An unknown migration or a changed applied checksum is rejected. |

SQL: [base schema](db/migrations/001_initial.sql), [AI budget](db/migrations/002_ai_budget.sql), and [migration runner](apps/api/src/db/migrate.ts).

## Grounding and failure behavior

| Feature | What the model can do | What happens without a valid model result |
| --- | --- | --- |
| Ball commentary | Select `A` or `B` from two lines built from the current delivery. It cannot write a new line. | Retain the saved rules line. |
| Ask | Route unmatched question text to an allowlisted intent or `unsupported`. Recognized questions, including “Who has the most runs?”, skip the model. Server queries calculate and format all stats. | Known local intents keep working. Unsupported or invalid routing returns a scope refusal. A misclassified question can still get the wrong category of answer, but the model cannot supply the numbers. |
| Chat | Return `ALLOW` or `BLOCK` for submitted text after the local filter. | Blocked input gets 422. If a verdict is required but unavailable, return 503 with no message saved or broadcast. Rules-only mode uses a limited local filter. |
| Highlights | Select three distinct indexes from precomputed innings facts. | Keep the three rules highlights; model output cannot rewrite the stats. |

The capped adapter is off by default. In capped mode an API boot must be explicitly armed for one window before making requests. The adapter reserves in PostgreSQL before sending, with separate feature budgets, endpoint/model pinning, a 2.4-second deadline and no retries or paid fallback. Restart disarms the process. A provider 401, 403 or 429 stops it locally and attempts a durable pause. Reservations do not prove provider charges or available quota. See the [AI runbook](docs/judging-ai.md) for privacy, operating limits and rollback.

## Trade-offs and scale

| Choice | Why it fits this release | Limit |
| --- | --- | --- |
| One simulator and socket hub | Keeps commit order, fan-out and operation simple at demo scale; no Redis or extra platform costs. | A restart interrupts live service. At 100,000 fans, first expect socket memory, connection limits, egress and the per-event fan-out loop to saturate, especially during a reconnect wave. This is a scaling assessment, not a measured capacity claim. |
| Durable PostgreSQL replay with bounded queues | Persisted balls survive process restarts; slow clients cannot build unlimited buffers. | A reconnect wave drives many reads. HTTP replay without an explicit limit streams one JSON response through a fixed committed sequence, reading at most 200 rows at a time and waiting when the client cannot keep up. Callers can page explicitly to limit transfer size. The ledger and the total cost of a full-history request grow as the simulator runs. |
| Score first, optional AI second | Official delivery does not wait for a model, and candidate selection keeps stats under server control. | The app can miss AI commentary during budget exhaustion, contention or outages. A short capped window does not meet an all-day AI requirement. |
| Browser shell and public snapshot cache | The last score can survive an offline reload without caching authenticated API responses. | No live or full detailed history offline. Browser support and permissions affect microphone and push. Push is best-effort: a crash after advancing the watermark can lose an alert. |
| Free split hosting | Static frontend and one small API/database keep the demo inexpensive. | Render can sleep, and free PostgreSQL expires. Split origins require correct CORS, WebSocket Origin and frontend CSP. Keepalive cannot extend database lifetime. |

**If scaling beyond the demo:** Keep one scoring writer and the durable sequence. Introduce a transactional outbox or equivalent post-commit publishing mechanism, multiple socket gateways with Redis or a broker for live fan-out, and shared cached snapshots or replay batches to absorb reconnect spikes. Redis pub/sub alone is not durable replay; keep the ledger as the recovery path. Move chat and other optional background work behind independent limits. None of that multi-instance design ships in this release.

**Verification boundary:** The release passed the local 50-client replay/fan-out test. That does not establish the one-second end-to-end requirement on the public link. See [local results](test-run/RESULTS.md) and [hosted acceptance](docs/release-runbook.md#hosted-50-client-acceptance). Migration `002_ai_budget` applies even with AI off; an older backend may reject the migration journal. Use a schema-compatible build for rollback.
