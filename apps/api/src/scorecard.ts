import { overs, rate, teamFor, type Dismissal, type Outcome, type State } from './cricket.js';

export type ScoredDelivery = {
  batter: string;
  bowler: string;
  kind: Outcome['kind'];
  dismissal?: Dismissal;
  over: number;
  delivery: string;
  runs: number;
  batRuns: number;
  extraRuns: number;
  legal: boolean;
};

type WicketDetails = Partial<Dismissal> & { bowler: string };

type Contribution = { name: string; runs: number; balls: number };
const pair = (wicket: number, first: string, second: string) => ({
  wicket, runs: 0, balls: 0, extras: 0, active: false,
  batters: [first, second].map((name): Contribution => ({ name, runs: 0, balls: 0 })),
});

export function inningsCard(state: State, deliveries: ScoredDelivery[]) {
  const team = teamFor(state.innings);
  const batterLine = (name: string): { name: string; runs: number; balls: number; fours: number; sixes: number; status: 'out' | 'not-out'; dismissal?: WicketDetails } =>
    ({ name, runs: 0, balls: 0, fours: 0, sixes: 0, status: 'not-out' });
  const batters = new Map<string, ReturnType<typeof batterLine>>();
  const bowlers = new Map<string, { legal: number; runs: number; wickets: number; overs: Map<number, { legal: number; runs: number }> }>();
  const extras = { total: 0, wides: 0, noBalls: 0 };
  const fallOfWickets: { wicket: number; runs: number; batter: string; delivery: string; dismissal: WicketDetails }[] = [];
  let runs = 0;
  const partnerships: ReturnType<typeof pair>[] = [];
  let partnership = pair(1, team.players[0], team.players[1]);

  // Both openers have entered the innings, even if one never faces a ball.
  for (const name of team.players.slice(0, 2)) batters.set(name, batterLine(name));
  for (const [i, ball] of deliveries.entries()) {
    const batter = batters.get(ball.batter) ?? batterLine(ball.batter);
    batters.set(ball.batter, batter);
    batter.runs += ball.batRuns;
    // Match the simulator’s live batting figures for illegal deliveries.
    const faced = Number(ball.legal || ball.batRuns > 0);
    batter.balls += faced;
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
    partnership.extras += ball.extraRuns;
    const contribution = partnership.batters.find(entry => entry.name === ball.batter)!;
    contribution.runs += ball.batRuns;
    contribution.balls += faced;

    if (ball.kind === 'wicket') {
      batter.status = 'out';
      const dismissal = { ...ball.dismissal, bowler: ball.bowler };
      batter.dismissal = dismissal;
      bowler.wickets++;
      fallOfWickets.push({ wicket: fallOfWickets.length + 1, runs, batter: ball.batter, delivery: ball.delivery, dismissal });
      partnerships.push(partnership);
      // The simulator replaces only the dismissed batter, in batting order.
      // A wicket on the final ball does not create another pair at the crease.
      if (i < deliveries.length - 1 || !state.ended) {
        const survivor = partnership.batters.find(entry => entry.name !== ball.batter)!;
        partnership = pair(partnership.wicket + 1, survivor.name, team.players[partnership.wicket + 1]);
      }
    }
  }
  if (partnerships.at(-1) !== partnership) {
    partnership.active = !state.ended;
    partnerships.push(partnership);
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
    extras, fallOfWickets, yetToBat: team.players.filter(name => !batters.has(name)), partnerships,
    partnership: state.ended ? null : { runs: partnership.runs, balls: partnership.balls },
  };
}
