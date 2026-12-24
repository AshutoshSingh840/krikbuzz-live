import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chaseLine, fixtureStatus, ballToken } from '../../apps/web/src/lib/format.js';
import { mergeBalls, mergeChat, mergeSummaries, WINDOW } from '../../apps/web/src/lib/live.js';
import type { Ball, Match, Score } from '../../apps/web/src/lib/types.js';

const score: Score = { innings: 2, team: 'AUS', runs: 14, wickets: 1, legal: 8, overs: '1.2', runRate: 10.5, target: 25, ended: false };
const match: Match = { id: 'demo', name: 'India vs Australia', maxOvers: 5, teams: ['IND', 'AUS'], score, prediction: null, result: null };
const ball = (seq: number): Ball => ({ seq, matchId: 'demo', innings: 1, over: 0, delivery: '0.1', batter: 'Fan', bowler: 'Bowler', kind: 'runs', runs: 1, batRuns: 1, legal: true, overRuns: null });

test('React score helpers preserve chase, extra and connection-state labels', () => {
  assert.match(chaseLine(score, 5), /Need 11 from 22 balls/);
  assert.match(chaseLine({ ...score, runs: 24, ended: true }, 5), /match tied/);
  assert.deepEqual(ballToken({ kind: 'wide', runs: 1 }), { text: 'wd', tone: 'extra' });
  assert.deepEqual(ballToken({ kind: 'wicket', runs: 0 }), { text: 'W', tone: 'wicket' });
  assert.deepEqual(fixtureStatus(match, 'offline'), ['offline', 'Offline']);
  assert.deepEqual(fixtureStatus({ ...match, score: { ...score, ended: true } }, 'live'), ['interval', 'Innings break']);
});

test('React delivery merge deduplicates, orders, enriches and bounds retained history', () => {
  const first = mergeBalls([], 0, Array.from({ length: WINDOW + 20 }, (_, i) => ball(i + 1)));
  assert.equal(first.balls.length, WINDOW);
  assert.equal(first.lastSeq, WINDOW + 20);
  const next = mergeBalls(first.balls, first.lastSeq, [{ ...ball(first.lastSeq), commentary: 'updated' }, ball(first.lastSeq - 1)]);
  assert.equal(next.lastSeq, first.lastSeq);
  assert.equal(next.balls.length, WINDOW);
  assert.equal(next.balls.at(-1)?.commentary, 'updated');
  assert.equal(new Set(next.balls.map(b => b.seq)).size, WINDOW);
});

test('React chat and summaries merge without duplicates and keep recent innings', () => {
  const message = (id: number) => ({ id, name: 'Fan', text: 'hello', createdAt: id });
  assert.deepEqual(mergeChat([message(2)], [message(1), message(2)]).map(m => m.id), [1, 2]);
  assert.deepEqual(mergeSummaries([{ innings: 1, highlights: ['old'] }, { innings: 2, highlights: ['old'] }], [{ innings: 2, highlights: ['AI'] }, { innings: 3, highlights: ['new'] }]), [{ innings: 2, highlights: ['AI'] }, { innings: 3, highlights: ['new'] }]);
});
