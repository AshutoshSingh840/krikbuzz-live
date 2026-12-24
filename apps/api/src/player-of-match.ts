import { teamFor } from './cricket.js';
import type { ScoredDelivery } from './scorecard.js';

export type PlayerOfMatch = { name: string; team: string; runs: number; wickets: number; points: number };
export type MatchDelivery = Pick<ScoredDelivery, 'batter' | 'batRuns' | 'bowler' | 'kind'> & { innings: number };
const WICKET_POINTS = 20;

export function selectPlayerOfMatch(deliveries: MatchDelivery[]): PlayerOfMatch | null {
  const figures = new Map<string, PlayerOfMatch>();
  function credit(team: string, name: string, runs: number, wickets: number) {
    const key = `${team}:${name}`;
    const player = figures.get(key) ?? { name, team, runs: 0, wickets: 0, points: 0 };
    player.runs += runs;
    player.wickets += wickets;
    player.points += runs + WICKET_POINTS * wickets;
    figures.set(key, player);
  }
  for (const ball of deliveries) {
    if (ball.batRuns > 0) credit(teamFor(ball.innings).code, ball.batter, ball.batRuns, 0);
    if (ball.kind === 'wicket') credit(teamFor(ball.innings + 1).code, ball.bowler, 0, 1);
  }
  // Prefer more wickets on equal points, then use a stable name and team order.
  const order = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
  return [...figures.values()].sort((a, b) => b.points - a.points || b.wickets - a.wickets || order(a.name, b.name) || order(a.team, b.team))[0] ?? null;
}
