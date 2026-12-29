import { dismissalLabel } from './format';
import type { Ball, ChatMessage, Match, PredictionWindow, Summary } from './types';

export const WINDOW = 120;
export const SNAPSHOT_SIZE = 40;
export const CATCHUP_LIMIT = 200;
export const CHAT_LIMIT = 200;

export function mergeBalls(current: Ball[], lastSeq: number, incoming: Ball[] | undefined) {
  if (!incoming?.length) return { balls: current, lastSeq };
  const bySeq = new Map(current.map((b) => [b.seq, b]));
  for (const b of incoming) bySeq.set(b.seq, { ...bySeq.get(b.seq), ...b });
  return {
    balls: [...bySeq.values()].sort((a, b) => a.seq - b.seq).slice(-WINDOW),
    lastSeq: Math.max(lastSeq, ...incoming.map((b) => b.seq)),
  };
}

export const openingInningsFor = (innings: number) => innings - Number(innings % 2 === 0);

export function applyLatestBall(match: Match | null, balls: Ball[]): Match | null {
  const last = balls.at(-1);
  if (!last || !match || last.seq < (match.seq ?? 0)) return match;
  const openingInnings = openingInningsFor(last.innings);
  // The opening ball carries the new round. Do not show a prior round's toss
  // if a bounded tail arrived without its first delivery.
  const roundInfo = balls.findLast(ball => ball.roundInfo?.openingInnings === openingInnings)?.roundInfo
    ?? (match.roundInfo?.openingInnings === openingInnings ? match.roundInfo : undefined);
  const sameFinal = last.innings === match.score?.innings && last.result === match.result;
  const award = last.playerOfMatch === undefined && sameFinal ? match.playerOfMatch : last.playerOfMatch;
  return {
    ...match, roundInfo,
    score: last.score ?? match.score,
    prediction: last.prediction ?? match.prediction,
    result: last.result ?? null,
    // Older final deliveries can omit the award calculated by the match snapshot.
    playerOfMatch: last.result ? award ?? null : null,
  };
}

export function mergeSummaries(current: Summary[], incoming: Summary[]) {
  const byInnings = new Map(current.map((s) => [s.innings, s]));
  for (const s of incoming) byInnings.set(s.innings, s);
  return [...byInnings.values()].sort((a, b) => a.innings - b.innings).slice(-2);
}

export function mergeChat(current: ChatMessage[], incoming: ChatMessage[]) {
  const byId = new Map([...incoming, ...current].map((m) => [m.id, m]));
  return [...byId.values()].sort((a, b) => a.id - b.id).slice(-CHAT_LIMIT);
}

export function liveMatch(matches: Match[]) {
  return [...matches].reverse().find((m) => !m.result) ?? matches.at(-1) ?? null;
}

export const pickKey = (userId: string | undefined, p: Pick<PredictionWindow, 'innings' | 'over'>) => `${userId ?? 'guest'}:${p.innings}:${p.over}`;

export const endsOver = (ball: Pick<Ball, 'legal' | 'delivery'>) => ball.legal && /\.6$/.test(String(ball.delivery));

export function previousOver(balls: Ball[], innings: number | undefined) {
  const previous = balls.findLast((b) => b.overRuns != null && b.innings === innings);
  return previous ? { over: previous.over, runs: previous.overRuns as number } : null;
}

export type ScoreMoment = { kind: 'four' | 'six' | 'wicket'; seq: number; innings: number; from: number; to: number };

export function scoreMoment(match: Match, ball: Ball): ScoreMoment | null {
  const score = ball.score;
  if (!score || ball.seq <= (match.seq ?? 0) || score.innings !== ball.innings) return null;
  if (ball.kind === 'wicket') {
    return score.wickets > 0 ? { kind: 'wicket', seq: ball.seq, innings: ball.innings, from: score.wickets - 1, to: score.wickets } : null;
  }
  if (ball.batRuns !== 4 && ball.batRuns !== 6) return null;
  // The existing delivery contains total runs, including extras. Animate only the
  // runs off the bat; any extras arrive with the final committed total.
  if (!Number.isInteger(ball.runs) || ball.runs < ball.batRuns || ball.runs > score.runs) return null;
  return { kind: ball.batRuns === 4 ? 'four' : 'six', seq: ball.seq, innings: ball.innings, from: score.runs - ball.runs, to: score.runs };
}

export function announcement(ball: Ball, teamCode: string) {
  const s = ball.score;
  if (!s) return '';
  const line = `${teamCode} ${s.runs}/${s.wickets} after ${s.overs}`;
  let lead = '';
  if (ball.kind === 'wicket') lead = `Wicket! ${ball.batter}. ${dismissalLabel({ ...ball.dismissal, bowler: ball.bowler })}.`;
  else if (ball.batRuns === 6) lead = `Six by ${ball.batter}.`;
  else if (ball.batRuns === 4) lead = `Four by ${ball.batter}.`;
  const award = ball.playerOfMatch ? ` Player of the Match: ${ball.playerOfMatch.name}.` : '';
  return lead || ball.result ? `${lead} ${line}. ${ball.result ?? ''}${award}`.trim() : '';
}
