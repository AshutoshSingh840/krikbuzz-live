# Migration QA

See the [local verification record](RESULTS.md) for executed checks and their limits. Run the commands in the [project README](../README.md) to build and test React, Express and PostgreSQL. The tests never fall back to the production database. AI and push tests use injected providers, and the browser run uses a local app and its own PostgreSQL schema.

This repository starts with the React, Express and PostgreSQL build. Earlier Bun/SQLite test runs are not counted as evidence here. Use [TASKS.txt](../TASKS.txt) for open release checks and the [device checklist](device-checklist.md) for physical devices.
