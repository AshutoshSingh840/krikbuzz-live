import type pg from 'pg';
import { bucketFor, buckets, deliver, initial, overs, rate, roll, teamFor, teams, type Dismissal, type Outcome, type State } from '../cricket.js';
import { lines, type Intent } from '../ai.js';
import { fail } from '../http.js';
import { demoRound, demoVenue } from '../fixture.js';
import { inningsCard, type ScoredDelivery } from '../scorecard.js';
import { selectPlayerOfMatch, type MatchDelivery, type PlayerOfMatch } from '../player-of-match.js';
import { findMigrationsDir, migrate } from './migrate.js';
import { createPool, queryable, transaction, type Queryable, type TxOptions } from './pool.js';

export { ApiError, fail } from '../http.js';
export type { Queryable, RunResult, TxOptions } from './pool.js';

export type StoreOptions = { migrationsDir?: string; pool?: pg.PoolConfig };
export type Store = Awaited<ReturnType<typeof openStore>>;
export type Ball = Awaited<ReturnType<Store['step']>>['ball'];

const MATCH = 'demo';
const CHAT_WINDOW = 10_000, CHAT_LIMIT = 5, PURGE_EVERY = 60_000;
const round = (i: number) => Math.ceil(i / 2);
const rowToBall = (row: any) => ({ ...row.payload, seq: row.seq as number, commentary: row.commentary as string, commentarySource: row.source as string });

export async function openStore(connectionString: string, maxOvers: number, options: StoreOptions = {}) {
  if (!Number.isInteger(maxOvers) || maxOvers < 1 || maxOvers > 50) throw new Error('MAX_OVERS must be 1–50');
  const pool = createPool(connectionString, options.pool);
  const db = queryable(pool);
  try {
    await migrate(pool, options.migrationsDir ?? await findMigrationsDir());
    await db.run('INSERT INTO match_state(id, max_overs) VALUES($1, $2) ON CONFLICT (id) DO NOTHING', MATCH, maxOvers);
    const stored = await db.one('SELECT max_overs FROM match_state WHERE id=$1', MATCH);
    if (stored.max_overs !== maxOvers) throw new Error('MAX_OVERS differs from this database; use a new database');
  } catch (error) {
    await pool.end();
    throw error;
  }

  const tx = <T>(fn: (q: Queryable) => Promise<T>, txOptions?: TxOptions) => transaction(pool, fn, txOptions);
  const read = <T>(fn: (q: Queryable) => Promise<T>) => tx(fn, { readOnly: true });

  const latest = async (q: Queryable): Promise<State> =>
    (await q.one('SELECT state FROM innings ORDER BY id DESC LIMIT 1'))?.state ?? initial();
  const inningsState = async (q: Queryable, id: number): Promise<State | null> =>
    (await q.one('SELECT state FROM innings WHERE id=$1', id))?.state ?? null;
  const target = async (q: Queryable, s: State) =>
    s.innings % 2 === 0 ? ((await inningsState(q, s.innings - 1))?.runs ?? 0) + 1 : null;
  const high = async (q: Queryable = db): Promise<number> => (await q.one('SELECT seq FROM match_state WHERE id=$1', MATCH)).seq;

  async function score(q: Queryable, s: State, t?: number | null) {
    if (t === undefined) t = await target(q, s);
    const team = teamFor(s.innings);
    const stats = await q.all('SELECT name, runs, balls FROM players WHERE innings=$1 ORDER BY runs DESC, name', s.innings);
    const batters = [...new Set([s.striker, s.partner])].map(index => stats.find(p => p.name === team.players[index]) ?? { name: team.players[index], runs: 0, balls: 0 });
    return { innings: s.innings, team: team.code, runs: s.runs, wickets: s.wickets, legal: s.legal, overs: overs(s.legal), runRate: rate(s.runs, s.legal), batters, target: t, ended: s.ended };
  }
  const window = (s: State) => s.ended
    ? { innings: s.innings + 1, over: 0, open: true }
    : { innings: s.innings, over: Math.floor(s.legal / 6) + Number(s.overStarted), open: !s.overStarted || Math.floor(s.legal / 6) + 1 < maxOvers };

  async function result(q: Queryable, s: State) {
    if (!s.ended || s.innings % 2 !== 0) return null;
    const first = (await inningsState(q, s.innings - 1))!;
    if (s.runs > first.runs) {
      const wickets = 10 - s.wickets;
      return `${teamFor(s.innings).name} won by ${wickets} ${wickets === 1 ? 'wicket' : 'wickets'}.`;
    }
    if (s.runs === first.runs) return 'The demo match was tied.';
    const margin = first.runs - s.runs;
    return `${teamFor(first.innings).name} won by ${margin} ${margin === 1 ? 'run' : 'runs'}.`;
  }

  async function selectAward(q: Queryable, innings: number, finalBall?: MatchDelivery) {
    const rows = await q.all<{ payload: MatchDelivery }>('SELECT payload FROM deliveries WHERE innings BETWEEN $1 AND $2', innings - 1, innings);
    const deliveries = rows.map(row => row.payload);
    if (finalBall) deliveries.push(finalBall);
    return selectPlayerOfMatch(deliveries);
  }

  async function savedAward(q: Queryable, s: State, seq: number) {
    if (!s.ended || s.innings % 2 !== 0) return null;
    const row = await q.one<{ payload: { playerOfMatch?: PlayerOfMatch | null } }>('SELECT payload FROM deliveries WHERE seq=$1', seq);
    // Completed rounds from before the award was added are still backed by the ledger.
    return row?.payload.playerOfMatch === undefined ? selectAward(q, s.innings) : row.payload.playerOfMatch;
  }

  const snapshot = () => read(async q => {
    const s = await latest(q);
    const previous = s.innings % 2 === 0 ? await inningsState(q, s.innings - 1) : null;
    const highlights = (await q.all('SELECT id AS innings, summary FROM innings WHERE summary IS NOT NULL ORDER BY id DESC LIMIT 2'))
      .map(row => ({ innings: row.innings as number, ...row.summary }));
    const seq = await high(q);
    const opening = 2 * round(s.innings) - 1;
    const firstBall = seq ? await q.one<{ payload: { createdAt?: number; roundInfo?: ReturnType<typeof demoRound> } }>(
      'SELECT payload FROM deliveries WHERE innings=$1 ORDER BY seq LIMIT 1', opening,
    ) : undefined;
    return {
      id: MATCH, name: 'India vs Australia', teams, maxOvers, seq, score: await score(q, s), prediction: window(s),
      venue: demoVenue, roundInfo: firstBall?.payload.roundInfo ?? demoRound(opening, firstBall?.payload.createdAt ?? null),
      playerOfMatch: await savedAward(q, s, seq),
      previous: previous ? await score(q, previous) : null, result: await result(q, s), highlights,
    };
  });

  // Read the cursor, innings and ledger from the same committed snapshot. The
  // rolling demo exposes only the two innings in the current match round.
  const scorecard = () => read(async q => {
    const seq = await high(q);
    const s = await latest(q);
    const first = round(s.innings) * 2 - 1;
    const innings = await q.all<{ id: number; state: State }>('SELECT id, state FROM innings WHERE id BETWEEN $1 AND $2 ORDER BY id', first, s.innings);
    const balls = await q.all<{ innings: number; payload: ScoredDelivery }>('SELECT innings, payload FROM deliveries WHERE innings BETWEEN $1 AND $2 ORDER BY seq', first, s.innings);
    return { seq, innings: innings.map(({ id, state }) => inningsCard(state, balls.filter(ball => ball.innings === id).map(ball => ball.payload))) };
  });

  const replay = async (since: number, limit?: number) =>
    (await db.all('SELECT seq, payload, commentary, source FROM deliveries WHERE seq>$1 ORDER BY seq' + (limit ? ' LIMIT $2' : ''), since, ...(limit ? [limit] : []))).map(rowToBall);
  const tailOf = async (q: Queryable, limit = 40) =>
    (await q.all('SELECT seq, payload, commentary, source FROM deliveries ORDER BY seq DESC LIMIT $1', limit)).reverse().map(rowToBall);
  const tail = (limit = 40) => tailOf(db, limit);

  const leaderboard = () => read(async q => {
    const r = round((await latest(q)).innings);
    return q.all(`SELECT u.id AS "userId", u.name, SUM(p.points)::int AS points, COUNT(*)::int AS predictions
      FROM predictions p JOIN users u ON u.id=p.user_id
      WHERE p.points IS NOT NULL AND p.innings BETWEEN $1 AND $2
      GROUP BY u.id ORDER BY points DESC, predictions DESC, lower(u.name), u.id LIMIT 100`, (r - 1) * 2 + 1, r * 2);
  });

  const leaders = (q: Queryable, i: number) =>
    q.all('SELECT name, runs FROM players WHERE innings BETWEEN $1 AND $2 ORDER BY runs DESC, name', 2 * round(i) - 1, 2 * round(i));
  const countBoundaries = async (q: Queryable, i: number) =>
    (await q.one<{ fours: number; sixes: number }>(`SELECT COUNT(*) FILTER (WHERE (payload->>'batRuns')::int=4)::int AS fours,
      COUNT(*) FILTER (WHERE (payload->>'batRuns')::int=6)::int AS sixes FROM deliveries WHERE innings=$1`, i))!;

  async function candidatesFor(q: Queryable, s: State) {
    const top = await q.all('SELECT name, runs FROM players WHERE innings=$1 AND runs>0 AND runs=(SELECT MAX(runs) FROM players WHERE innings=$1) ORDER BY name', s.innings);
    const scoring = top.length ? `${top.map(p => p.name).join(' and ')} ${top.length === 1 ? 'led the innings' : 'shared the top score'} with ${top[0].runs} runs.` : 'No batter scored off the bat.';
    const { fours, sixes } = await countBoundaries(q, s.innings);
    return [`${teamFor(s.innings).name} finished on ${s.runs}/${s.wickets} in ${overs(s.legal)} overs.`, scoring, `The innings included ${fours} fours and ${sixes} sixes.`, `The innings finished at a run rate of ${rate(s.runs, s.legal).toFixed(2)}.`];
  }

  // Holding the match row FOR UPDATE until commit makes seq order equal commit order, so readers never see a gap.
  const step = (outcome?: Outcome) => tx(async q => {
    await q.one('SELECT 1 FROM match_state WHERE id=$1 FOR UPDATE', MATCH);
    const last = await latest(q);
    const inningsBefore = last.innings;
    const prev = last.ended ? initial(last.innings + 1) : last;
    const t = await target(q, prev);
    const d = deliver(prev, outcome ?? roll(), t, maxOvers);
    const team = teamFor(prev.innings), opponent = teamFor(prev.innings + 1);
    const batter = team.players[prev.striker];
    const bowler = opponent.players[opponent.players.length - 1 - d.over % 5];
    let dismissal: Dismissal | undefined;
    if (d.shot.kind === 'wicket') {
      const kind = d.shot.dismissal ?? 'bowled';
      if (kind === 'caught') {
        const fielders = opponent.players.filter(player => player !== bowler);
        dismissal = { kind, fielder: fielders[Math.floor(Math.random() * fielders.length)] };
      } else if (kind === 'stumped') {
        dismissal = { kind, fielder: opponent.keeper };
      } else dismissal = { kind };
    }
    await q.run('INSERT INTO innings(id, state) VALUES($1, $2) ON CONFLICT (id) DO UPDATE SET state=excluded.state', prev.innings, JSON.stringify(d.state));
    if (d.legal || d.shot.bat > 0) await q.run(`INSERT INTO players(innings, name, runs, balls) VALUES($1, $2, $3, 1)
      ON CONFLICT (innings, name) DO UPDATE SET runs=players.runs+excluded.runs, balls=players.balls+1`, prev.innings, batter, d.shot.bat);
    const delivery = {
      type: 'ball' as const, matchId: MATCH, innings: prev.innings, over: d.over, delivery: d.delivery, batter, bowler, kind: d.shot.kind,
      ...(dismissal && { dismissal }),
      runs: d.shot.bat + d.shot.extra, batRuns: d.shot.bat, extraRuns: d.shot.extra, legal: d.legal, score: await score(q, d.state, t),
      prediction: window(d.state), overRuns: d.settled, createdAt: Date.now(), result: await result(q, d.state),
    };
    const event = {
      ...delivery,
      ...(prev.innings % 2 === 1 && !prev.overStarted && prev.legal === 0 && { roundInfo: demoRound(prev.innings, delivery.createdAt) }),
      ...(delivery.result && { playerOfMatch: await selectAward(q, prev.innings, delivery) }),
    };
    const commentary = lines(event)[0];
    const { seq } = await q.one('UPDATE match_state SET seq=seq+1 WHERE id=$1 RETURNING seq', MATCH) as { seq: number };
    await q.run('INSERT INTO deliveries(seq, innings, payload, commentary, source) VALUES($1, $2, $3, $4, $5)', seq, prev.innings, JSON.stringify(event), commentary, 'rules');
    if (d.settled !== null) await q.run(`UPDATE predictions SET points=CASE ABS(bucket-$1::int) WHEN 0 THEN 10 WHEN 1 THEN 3 ELSE 0 END
      WHERE innings=$2 AND over_no=$3 AND points IS NULL`, bucketFor(d.settled), prev.innings, d.over);
    let summary: { innings: number; candidates: string[] } | null = null;
    if (d.state.ended) {
      // If the innings ends early, an already-entered prediction for a never-started future over is void.
      await q.run('DELETE FROM predictions WHERE innings=$1 AND over_no>$2 AND points IS NULL', prev.innings, d.over);
      const candidates = await candidatesFor(q, d.state);
      await q.run('UPDATE innings SET summary=$1 WHERE id=$2', JSON.stringify({ highlights: candidates.slice(0, 3), source: 'rules' }), d.state.innings);
      summary = { innings: d.state.innings, candidates };
    }
    return { ball: { ...event, seq, commentary, commentarySource: 'rules' }, inningsBefore, summary };
  });

  // FOR SHARE lets predictions run in parallel with each other while excluding a concurrent step.
  const predict = (userId: string, i: number, o: number, b: number) => tx(async q => {
    await q.one('SELECT 1 FROM match_state WHERE id=$1 FOR SHARE', MATCH);
    if (await q.one('SELECT 1 FROM predictions WHERE innings=$1 AND over_no=$2 AND user_id=$3', i, o, userId)) fail(409, 'You already predicted this over.');
    const w = window(await latest(q));
    if (!w.open || w.innings !== i || w.over !== o) fail(409, 'This over is locked or is not the next over.');
    const inserted = await q.run('INSERT INTO predictions(innings, over_no, user_id, bucket) VALUES($1, $2, $3, $4) ON CONFLICT DO NOTHING', i, o, userId, b);
    if (!inserted.changes) fail(409, 'You already predicted this over.');
    return { innings: i, over: o, bucket: buckets[b] };
  });

  let lastPurge = 0;
  // NO KEY UPDATE serializes one user's attempts without blocking FK inserts (messages, predictions) for that user.
  async function reserveChat(id: string, now: number) {
    await tx(async q => {
      if (!await q.one('SELECT 1 FROM users WHERE id=$1 FOR NO KEY UPDATE', id)) fail(401, 'Sign in to continue.');
      await q.run('DELETE FROM chat_attempts WHERE user_id=$1 AND at<=$2', id, now - CHAT_WINDOW);
      if ((await q.one('SELECT COUNT(*)::int AS n FROM chat_attempts WHERE user_id=$1', id)).n >= CHAT_LIMIT) fail(429, 'Too many messages. Try again in 10 seconds.');
      await q.run('INSERT INTO chat_attempts(user_id, at) VALUES($1, $2)', id, now);
    });
    if (now - lastPurge >= PURGE_EVERY) {
      lastPurge = now;
      await db.run('DELETE FROM chat_attempts WHERE at<=$1', now - CHAT_WINDOW);
    }
  }
  const getChat = async () =>
    (await db.all('SELECT m.id, u.name, m.text, m.created_at AS "createdAt" FROM messages m JOIN users u ON u.id=m.user_id ORDER BY m.id DESC LIMIT 50')).reverse();
  async function addChat(user: { id: string; name: string }, text: string) {
    const createdAt = Date.now();
    const { id } = await db.one('INSERT INTO messages(user_id, text, created_at) VALUES($1, $2, $3) RETURNING id', user.id, text, createdAt);
    return { id: id as number, name: user.name, text, createdAt };
  }

  const answer = (intent: Intent) => read(async (q): Promise<string> => {
    const unsupported = 'I can only answer from this demo match’s stored data. Try the current score, top scorer, run rate, target, wickets, boundaries, last ball or result.';
    if (intent === 'unsupported') return unsupported;
    if (!await high(q)) return 'No deliveries have been recorded yet.';
    const s = await latest(q), t = await target(q, s), label = teamFor(s.innings).name;
    switch (intent) {
      case 'score': return `${label} ${s.runs}/${s.wickets} after ${overs(s.legal)} overs.`;
      case 'run_rate': return s.legal ? `${label} are scoring at ${rate(s.runs, s.legal).toFixed(2)} runs per over.` : 'A run rate needs at least one legal delivery.';
      case 'target':
        if (t === null && s.ended) return `${teamFor(s.innings + 1).name} need ${s.runs + 1} ${s.runs === 0 ? 'run' : 'runs'} to win. The chase has not started yet.`;
        return t === null ? 'There is no chase target yet.' : `${label} are chasing ${t}. ${s.runs >= t ? 'The target has been reached.' : s.ended ? 'The chase has ended.' : `${t - s.runs} more runs are needed to win.`}`;
      case 'wickets': return `${label} have lost ${s.wickets} ${s.wickets === 1 ? 'wicket' : 'wickets'} in this innings.`;
      case 'last_ball': { const b = (await tailOf(q, 1))[0]; return `Delivery ${b.delivery}: ${b.commentary}`; }
      case 'top_scorer': {
        const rows = await leaders(q, s.innings);
        if (!rows.length || rows[0].runs === 0) return 'No batter has scored off the bat yet.';
        const top = rows.filter(p => p.runs === rows[0].runs);
        return `${top.map(p => p.name).join(' and ')} ${top.length === 1 ? 'leads' : 'are tied at the top'} with ${rows[0].runs} runs in the current match.`;
      }
      case 'boundaries': { const { fours, sixes } = await countBoundaries(q, s.innings); return `${label} have hit ${fours} fours and ${sixes} sixes in this innings.`; }
      case 'recent_summary': return s.ended ? (await candidatesFor(q, s)).slice(0, 3).join(' ') : `This innings is still live. ${label} are ${s.runs}/${s.wickets} after ${overs(s.legal)} overs.`;
      case 'result': return (await result(q, s)) ?? 'The current demo match has not finished yet.';
    }
    return unsupported;
  });

  let closing: Promise<void> | undefined;
  return {
    pool, tx, run: db.run, one: db.one, all: db.all,
    high: () => high(), replay, tail, snapshot, scorecard, step, leaderboard, predict, reserveChat, getChat, addChat, answer,
    innings: (id: number) => inningsState(db, id),
    summaryCandidates: (s: State) => read(q => candidatesFor(q, s)),
    currentInnings: async () => (await latest(db)).innings,
    close: () => (closing ??= pool.end()),
  };
}
