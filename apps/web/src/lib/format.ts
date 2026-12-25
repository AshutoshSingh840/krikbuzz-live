import type { Ball, Match, RoundInfo, Score, TeamRef, WicketDetails } from './types';

export const BUCKETS = ['0–5', '6–10', '11+'] as const;

export const overLabel = (zeroBased: number) => `Over ${Number(zeroBased) + 1}`;

export function teamLabel(team: TeamRef): string {
  if (team == null) return '';
  if (typeof team === 'string') return team;
  return team.name ?? team.code ?? '';
}

export function teamCode(team: TeamRef): string {
  if (team == null) return '';
  if (typeof team === 'string') return team.length <= 4 ? team.toUpperCase() : team.slice(0, 3).toUpperCase();
  return team.code ?? teamLabel(team).slice(0, 3).toUpperCase();
}

export function resolveTeam(teams: TeamRef[] | undefined, team: TeamRef) {
  const list = Array.isArray(teams) ? teams : [];
  const key = typeof team === 'string' ? team : team?.code ?? team?.name;
  const found = list.find((t) => typeof t === 'object' && t && (t.code === key || t.name === key));
  if (found && typeof found === 'object') return { code: found.code ?? teamCode(found), name: found.name ?? found.code };
  return { code: teamCode(team), name: teamLabel(team) };
}

export function resultText(result: Match['result'] | undefined): string {
  if (!result) return '';
  if (typeof result === 'string') return result;
  return result.summary ?? result.text ?? result.description ?? (result.winner ? `${teamLabel(result.winner)} won` : '');
}

export function timeLabel(iso: string | number) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function isoTime(value: string | number) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

export function dismissalLabel(d?: WicketDetails): string {
  if (!d?.bowler) return 'Out';
  switch (d.kind) {
    case 'caught': return d.fielder ? `Caught by ${d.fielder} off ${d.bowler}` : `Caught off ${d.bowler}`;
    case 'stumped': return d.fielder ? `Stumped by ${d.fielder} off ${d.bowler}` : `Stumped off ${d.bowler}`;
    case 'bowled': return `Bowled by ${d.bowler}`;
    case 'lbw': return `LBW to ${d.bowler}`;
    default: return `Out, wicket to ${d.bowler}`;
  }
}

export function scorecardDismissal(d?: WicketDetails): string {
  if (!d?.bowler) return dismissalLabel(d);
  switch (d.kind) {
    case 'caught': return d.fielder ? `c ${d.fielder} b ${d.bowler}` : dismissalLabel(d);
    case 'stumped': return d.fielder ? `st ${d.fielder} b ${d.bowler}` : dismissalLabel(d);
    case 'bowled': return `b ${d.bowler}`;
    case 'lbw': return `lbw b ${d.bowler}`;
    default: return dismissalLabel(d);
  }
}

export type Tone = 'wicket' | 'extra' | 'six' | 'four' | 'dot' | 'run';

export function ballToken(ball: Pick<Ball, 'kind' | 'runs'> & Partial<Pick<Ball, 'batRuns'>>): { text: string; tone: Tone } {
  if (ball.kind === 'wicket') return { text: 'W', tone: 'wicket' };
  if (ball.kind === 'wide') return { text: ball.runs > 1 ? `${ball.runs}wd` : 'wd', tone: 'extra' };
  if (ball.kind === 'no-ball') return { text: ball.batRuns ? `${ball.batRuns}nb` : 'nb', tone: 'extra' };
  const runs = ball.batRuns ?? ball.runs ?? 0;
  if (runs === 6) return { text: '6', tone: 'six' };
  if (runs === 4) return { text: '4', tone: 'four' };
  return { text: runs === 0 ? '•' : String(runs), tone: runs === 0 ? 'dot' : 'run' };
}

export function currentOver(balls: Ball[]) {
  const last = balls.at(-1);
  if (!last) return { over: null, balls: [] as Ball[] };
  const inOver = balls.filter((b) => b.innings === last.innings && b.over === last.over);
  return { over: last.over, innings: last.innings, completed: inOver.filter((b) => b.legal).length === 6, balls: inOver };
}

export function chaseLine(score: Score | null | undefined, maxOvers: number) {
  if (!score || score.target == null) return '';
  const need = score.target - score.runs;
  if (need <= 0) return 'Target reached';
  const left = Math.max(0, maxOvers * 6 - score.legal);
  if (score.ended || left === 0) return need === 1 ? 'Scores level · match tied' : `Fell ${need - 1} run${need === 2 ? '' : 's'} short`;
  const rrr = ((need * 6) / left).toFixed(2);
  return `Need ${need} from ${left} ball${left === 1 ? '' : 's'} · RRR ${rrr}`;
}

export type FixtureTone = '' | 'offline' | 'result' | 'scheduled' | 'connecting' | 'interval' | 'live';

export function fixtureStatus(match: Match | null, connection: string): [FixtureTone, string] {
  if (!match) return ['', ''];
  if (connection === 'offline') return ['offline', 'Offline'];
  if (match.result) return ['result', 'Result'];
  if (!match.score) return ['scheduled', 'Upcoming'];
  if (connection !== 'live') return ['connecting', 'Connecting'];
  if (match.score.ended) return ['interval', 'Innings break'];
  return ['live', 'Live'];
}

export function tossLines(teams: TeamRef[], toss: RoundInfo['toss']) {
  const winner = resolveTeam(teams, toss.winner).name;
  const callerTeam = resolveTeam(teams, toss.callerTeam).name;
  return {
    result: `${winner} won the toss and chose to ${toss.decision}.`,
    call: `${toss.caller} (${callerTeam}) called ${toss.call}. The coin landed ${toss.landed}.`,
  };
}

export function fixtureStart(startedAt: number, timeZone: string) {
  const date = new Date(startedAt);
  return {
    iso: date.toISOString(),
    date: new Intl.DateTimeFormat('en-GB', { timeZone, day: 'numeric', month: 'short', year: 'numeric' }).format(date),
    time: new Intl.DateTimeFormat('en-IN', { timeZone, hour: 'numeric', minute: '2-digit', hour12: true, timeZoneName: 'short' }).format(date),
  };
}

export function fixtureFacts(match: Match): Array<[string, string]> {
  const facts: Array<[string, string]> = [];
  if (match.maxOvers) facts.push(['Format', `${match.maxOvers} overs per side`]);
  if (match.result) facts.push(['Result', resultText(match.result) || 'Match complete']);
  else if (match.score?.team && !match.score.ended) facts.push(['Batting', resolveTeam(match.teams, match.score.team).name]);
  else if (match.score?.ended) facts.push(['Innings', 'Complete']);
  if (!facts.length) facts.push(['Status', 'Match yet to start']);
  return facts;
}

export function bucketForRuns(runs: number) {
  return BUCKETS[runs < 6 ? 0 : runs < 11 ? 1 : 2];
}

export function initials(name: string) {
  return name.trim().split(/\s+/u).slice(0, 2).map((part) => Array.from(part)[0]).join('').toUpperCase() || '?';
}
