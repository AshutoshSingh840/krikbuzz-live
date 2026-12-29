# Competition submission handoff

The verified release source is on `main`, and matching application code is deployed to public staging with AI off. The stated deadline was 27 December 2026, 11:59 PM IST; links lock after submission.

## Portal fields

| Field | What belongs here |
| --- | --- |
| GitHub repo link | Public repo [AshutoshSingh840/krikbuzz-live](https://github.com/AshutoshSingh840/krikbuzz-live). The verified release was merged into the default `main` branch. |
| Live link to working solution | [Krikbuzz Live staging](https://krikbuzz-five-staging.vercel.app/) runs the verified frontend and API release with AI off. |
| What you built in 3 lines | Use the copy below. Mention real hosted AI only if verified for what judges will see. |

> Krikbuzz Live is a mobile-first five-over cricket match centre with a live scoreboard, both innings' scorecards and ordered replay when fans reconnect.<br>
> Fans can predict the next over, climb the leaderboard, chat and ask the scorer questions answered from match data.<br>
> A time-limited AI mode can select factual commentary and highlights, route Ask and moderate chat without delaying official scores.

## Remaining judging checks

- The [verification workflow](https://github.com/AshutoshSingh840/krikbuzz-live/actions/runs/52468550875) passed for deployed source `797342a`; the separate [GitGuardian check](https://github.com/AshutoshSingh840/krikbuzz-live/runs/162314449681) failed and remains open. Review the existing fixture finding explicitly; a local pattern scan is not a disposition.
- Matching API and frontend were deployed and basic smoke passed with AI and keepalive off. Verify account flows and [50 hosted clients](release-runbook.md#hosted-50-client-acceptance); loopback results do not prove public latency. Complete the [physical-device checklist](../test-run/device-checklist.md).
- If real AI is required for judging, meet the [measured quota, data and live acceptance gates](judging-ai.md). Do not claim the existing rules-only public demo demonstrates live AI. Confirm any proposed recording substitute with the organizer; do not assume it is accepted.
- Resolve public availability through **31 January 2027**. The currently recorded staging database expires **23 January 2027 at 20:11 UTC (24 January at 01:41 IST)**. A health-check schedule cannot extend database lifetime. Verify the shared free instance-hour allowance and cold-start expectations; arrange an approved no-cost continuity plan before relying on the current link.
- See the [demo walkthrough](walkthrough.md) and [release tracker](../TASKS.txt) for remaining checks.
