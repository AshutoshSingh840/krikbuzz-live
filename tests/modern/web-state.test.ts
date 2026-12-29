import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chaseLine, fixtureStatus, fixtureStart, ballToken, scorecardDismissal } from '../../apps/web/src/lib/format.js';
import { announcement, applyLatestBall, mergeBalls, mergeChat, mergeSummaries, WINDOW } from '../../apps/web/src/lib/live.js';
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

test('batting scorecard uses standard dismissal notation without guessing on old wickets', () => {
  const bowler = 'Tharindu Ratnayake';
  const fielder = 'Sineth Jayawardena';
  assert.equal(scorecardDismissal({ kind: 'caught', fielder, bowler }), 'c Sineth Jayawardena b Tharindu Ratnayake');
  assert.equal(scorecardDismissal({ kind: 'stumped', fielder, bowler }), 'st Sineth Jayawardena b Tharindu Ratnayake');
  assert.equal(scorecardDismissal({ kind: 'bowled', bowler }), 'b Tharindu Ratnayake');
  assert.equal(scorecardDismissal({ kind: 'lbw', bowler }), 'lbw b Tharindu Ratnayake');
  assert.equal(scorecardDismissal({ bowler }), 'Out, wicket to Tharindu Ratnayake');
  assert.equal(scorecardDismissal(), 'Out');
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

test('React retains a same-round legacy award but clears it on the first ball of the next round', () => {
  const playerOfMatch = { name: 'Darcie Brown', team: 'AUS', runs: 0, wickets: 2, points: 40 };
  const final = { ...ball(12), innings: 2, score: { ...score, ended: true }, result: 'Australia won.' };
  const rated = applyLatestBall(match, [{ ...final, playerOfMatch }])!;
  assert.equal(rated.playerOfMatch, playerOfMatch);
  assert.match(announcement({ ...final, playerOfMatch }, 'AUS'), /Player of the Match: Darcie Brown/);
  assert.equal(applyLatestBall(rated, [final])?.playerOfMatch, playerOfMatch);
  assert.equal(applyLatestBall(rated, [{ ...final, playerOfMatch: null }])?.playerOfMatch, null);
  assert.equal(applyLatestBall(rated, [{ ...ball(13), innings: 3 }])?.playerOfMatch, null);
});


test('round metadata follows the replay and never leaks a stale toss into a later round', () => {
  const roundInfo = {
    openingInnings: 1, startedAt: 0,
    toss: { caller: 'Alyssa Healy', callerTeam: 'AUS', call: 'heads', landed: 'tails', winner: 'IND', decision: 'bat' } as const,
  };
  const next = { ...roundInfo, openingInnings: 3, startedAt: 2 };
  const seeded = { ...match, seq: 12, roundInfo };
  assert.equal(applyLatestBall(seeded, [{ ...ball(11), innings: 2 }]), seeded);
  assert.equal(applyLatestBall(seeded, [{ ...ball(13), innings: 2 }])?.roundInfo, roundInfo);
  assert.equal(applyLatestBall(seeded, [{ ...ball(14), innings: 3 }])?.roundInfo, undefined);
  const replay = [ball(12), { ...ball(14), innings: 3, roundInfo: next }, { ...ball(15), innings: 4 }];
  assert.equal(applyLatestBall(seeded, replay)?.roundInfo, next);
  assert.equal(applyLatestBall({ ...seeded, roundInfo: next }, [replay[2]])?.roundInfo, next);
});

test('the fixture displays the date in the venue timezone across midnight', () => {
  const utc = '2026-12-25T20:35:00.000Z';
  const local = fixtureStart(Date.parse(utc), 'Asia/Kolkata');
  assert.equal(local.iso, utc);
  assert.equal(local.date, '26 Dec 2026');
  assert.match(local.time, /^2:05\s+am\s+IST$/i);
});
