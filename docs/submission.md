# Competition submission handoff

**Deadline: 27 December 2026, 11:59 PM IST.** Links lock after submission. Use the exact GitHub revision and live build that have passed the gates below. The verified source is published on `release/verification`; public staging still runs an earlier revision.

## Portal fields

| Field | What belongs here |
| --- | --- |
| GitHub repo link | Public repo [AshutoshSingh840/krikbuzz-live](https://github.com/AshutoshSingh840/krikbuzz-live) after the verified revision is on its default branch. Use a branch URL only if the portal accepts one and it resolves to the verified release. The [published verification branch](https://github.com/AshutoshSingh840/krikbuzz-live/tree/release/verification) contains the verified source at `41616ac`; `main` has not been updated to match. |
| Live link to working solution | [Krikbuzz Live staging](https://krikbuzz-five-staging.vercel.app/) is the existing public demo. Use it for the final candidate only after deploying and verifying the matching frontend and API. |
| What you built in 3 lines | Use the copy below. Mention real hosted AI only if verified for what judges will see. |

> Krikbuzz Live is a mobile-first five-over cricket match centre with a live scoreboard, both innings' scorecards and ordered replay when fans reconnect.<br>
> Fans can predict the next over, climb the leaderboard, chat and ask the scorer questions answered from match data.<br>
> A time-limited AI mode can select factual commentary and highlights, route Ask and moderate chat without delaying official scores.

## Before clicking Submit

- Verify the source and demo links as a signed-out visitor and confirm the portal accepts the source URL. The [verification workflow](https://github.com/AshutoshSingh840/krikbuzz-live/actions/runs/51773485247) passed for `41616ac`; the separate [GitGuardian check](https://github.com/AshutoshSingh840/krikbuzz-live/runs/160056206824) failed. Review the existing fixture findings explicitly; a local pattern scan is not a disposition.
- Deploy the matching API/frontend on the approved free hosts with AI and keepalive off first. Verify migration/rollback, account flows, score cadence, CSP/CORS, and [50 hosted clients](release-runbook.md#hosted-50-client-acceptance). Loopback results do not prove public latency. Complete the [physical-device checklist](../test-run/device-checklist.md).
- If real AI is required for judging, meet the [measured quota, data and live acceptance gates](judging-ai.md). Do not claim the existing rules-only public demo demonstrates live AI. Confirm any proposed recording substitute with the organizer; do not assume it is accepted.
- Resolve public availability through **31 January 2027**. The currently recorded staging database expires **23 January 2027 at 20:11 UTC (24 January at 01:41 IST)**. A health-check schedule cannot extend database lifetime. Verify the shared free instance-hour allowance and cold-start expectations; arrange an approved no-cost continuity plan before relying on the current link.
- Once the fields and the planned judging experience match, submit once and keep the confirmation. See the [demo walkthrough](walkthrough.md) and [release tracker](../TASKS.txt).
