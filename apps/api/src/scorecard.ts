import { overs, rate, teamFor, type Outcome, type State } from './cricket.js';

export type ScoredDelivery = {
  batter: string;
  bowler: string;
  kind: Outcome['kind'];
  over: number;
  delivery: string;
  runs: number;
  batRuns: number;
  extraRuns: number;
  legal: boolean;
};

export function inningsCard(state: State, deliveries: ScoredDelivery[]) {
  const team = teamFor(state.innings);
  const batterLine = (name: string) => ({ name, runs: 0, balls: 0, fours: 0, sixes: 0, status: 'not-out' as 'out' | 'not-out' });
  const batters = new Map<string, ReturnType<typeof batterLine>>();
  const bowlers = new Map<string, { legal: number; runs: number; wickets: number; overs: Map<number, { legal: number; runs: number }> }>();
  const extras = { total: 0, wides: 0, noBalls: 0 };
  const fallOfWickets: { wicket: number; runs: number; batter: string; delivery: string }[] = [];
  let runs = 0;
  let partnership = { runs: 0, balls: 0 };

  // Both openers have entered the innings, even if one never faces a ball.
  for (const name of team.players.slice(0, 2)) batters.set(name, batterLine(name));
  for (const ball of deliveries) {
    const batter = batters.get(ball.batter) ?? batterLine(ball.batter);
    batters.set(ball.batter, batter);
    batter.runs += ball.batRuns;
    // Match the simulator’s live batting figures for illegal deliveries.
    if (ball.legal || ball.batRuns > 0) batter.balls++;
    if (ball.batRuns === 4) batter.fours++;
    if (ball.batRuns === 6) batter.sixes++;
    extras.total += ball.extraRuns;
    if (ball.kind === 'wide') extras.wides += ball.extraRuns;
    if (ball.kind === 'no-ball') extras.noBalls += ball.extraRuns;

    const bowler = bowlers.get(ball.bowler) ?? { legal: 0, runs: 0, wickets: 0, overs: new Map() };
    bowlers.set(ball.bowler, bowler);
    const over = bowler.overs.get(ball.over) ?? { legal: 0, runs: 0 };
    bowler.overs.set(ball.over, over);
    bowler.legal += Number(ball.legal);
    bowler.runs += ball.runs;
    over.legal += Number(ball.legal);
    over.runs += ball.runs;
    runs += ball.runs;
    partnership.runs += ball.runs;
    partnership.balls += Number(ball.legal);

    if (ball.kind === 'wicket') {
      batter.status = 'out';
      bowler.wickets++;
      fallOfWickets.push({ wicket: fallOfWickets.length + 1, runs, batter: ball.batter, delivery: ball.delivery });
      partnership = { runs: 0, balls: 0 };
    }
  }
  // A new batter can be at the crease without having faced a delivery yet.
  for (const index of [state.striker, state.partner]) {
    const name = team.players[index];
    if (!batters.has(name)) batters.set(name, batterLine(name));
  }
  return {
    innings: state.innings, team: team.code, runs: state.runs, wickets: state.wickets, overs: overs(state.legal), ended: state.ended,
    batting: team.players.flatMap(name => { const row = batters.get(name); return row ? [row] : []; }),
    bowling: [...bowlers].map(([name, bowler]) => ({
      name, overs: overs(bowler.legal), maidens: [...bowler.overs.values()].filter(over => over.legal === 6 && over.runs === 0).length,
      runs: bowler.runs, wickets: bowler.wickets, economy: bowler.legal ? rate(bowler.runs, bowler.legal) : null,
    })),
    extras, fallOfWickets, yetToBat: team.players.filter(name => !batters.has(name)), partnership: state.ended ? null : partnership,
  };
}
