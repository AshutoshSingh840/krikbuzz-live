# Architecture and implementation plan

1. Keep cricket rules and public wire formats compatible while moving persistence to PostgreSQL and introducing migrations.
2. Serve REST with Express and live events with `ws`. Commit deliveries and prediction settlement before broadcasting. Replay missed deliveries in sequence after reconnect.
3. Replace browser DOM scripting with React components. Keep the mobile-first match centre, account and profile interactions, chat appearance, and offline and voice features.
4. Verify the built web app against a disposable PostgreSQL database and rerun the 50-client replay checks before any production cutover.

See the [architecture in the README](../README.md) and the [release runbook](release-runbook.md). Multi-instance fan-out and legacy SQLite import are separate projects.
