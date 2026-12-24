import assert from 'node:assert/strict';
import { test } from 'node:test';
import { teamFor } from '../../apps/api/src/cricket.js';
import { O, boot, schema, steps } from './helpers.js';

const path = '/api/matches/demo/scorecard';

test('scorecard covers both innings, survives restart and drops the completed round', async () => {
  const db = await schema();
  const first = await boot(db, { maxOvers: 2 });
  assert.deepEqual((await first.api(path)).json, { seq: 0, innings: [] });
  assert.equal((await first.api('/api/matches/other/scorecard')).status, 404);
  assert.equal((await first.api(path, { method: 'POST' })).status, 405);
  await steps(first.app, [O.wide, O.noBall, O.four, O.wicket, O.six]);
  const live = await first.api(path);
  assert.equal(live.status, 200);
  assert.equal(live.headers.get('cache-control'), 'no-store');
  assert.equal(live.json.seq, 5);
  const india = live.json.innings[0];
  assert.deepEqual({ team: india.team, runs: india.runs, wickets: india.wickets, overs: india.overs }, { team: 'IND', runs: 12, wickets: 1, overs: '0.3' });
  assert.deepEqual(india.batting, [
    { name: 'Smriti Mandhana', runs: 4, balls: 2, fours: 1, sixes: 0, status: 'out', dismissal: { kind: 'bowled', bowler: 'Darcie Brown' } },
    { name: 'Shafali Verma', runs: 0, balls: 0, fours: 0, sixes: 0, status: 'not-out' },
    { name: 'Jemimah Rodrigues', runs: 6, balls: 1, fours: 0, sixes: 1, status: 'not-out' },
  ]);
  assert.deepEqual(india.extras, { total: 2, wides: 1, noBalls: 1 });
  assert.deepEqual(india.fallOfWickets, [{ wicket: 1, runs: 6, batter: 'Smriti Mandhana', delivery: '0.2', dismissal: { kind: 'bowled', bowler: 'Darcie Brown' } }]);
  assert.deepEqual(india.partnership, { runs: 6, balls: 1 });
  assert.deepEqual(india.partnerships, [
    { wicket: 1, runs: 6, balls: 2, extras: 2, active: false, batters: [
      { name: 'Smriti Mandhana', runs: 4, balls: 2 }, { name: 'Shafali Verma', runs: 0, balls: 0 },
    ] },
    { wicket: 2, runs: 6, balls: 1, extras: 0, active: true, batters: [
      { name: 'Shafali Verma', runs: 0, balls: 0 }, { name: 'Jemimah Rodrigues', runs: 6, balls: 1 },
    ] },
  ]);
  assert.deepEqual(india.bowling, [{ name: 'Darcie Brown', overs: '0.3', maidens: 0, runs: 12, wickets: 1, economy: 24 }]);
  assert.equal(india.yetToBat[0], 'Harmanpreet Kaur');
  await steps(first.app, Array(9).fill(O.dot));
  await first.app.step(O.six);
  const chase = (await first.api(path)).json;
  assert.deepEqual(chase.innings.map((i: { team: string }) => i.team), ['IND', 'AUS']);
  assert.equal(chase.innings[0].bowling[1].maidens, 1);
  assert.equal(chase.innings[0].partnership, null);
  assert.equal(chase.innings[0].partnerships[1].active, false);
  assert.equal(chase.innings[1].partnerships[0].active, true);
  await first.app.close();
  const restarted = await boot(db, { maxOvers: 2 });
  assert.deepEqual((await restarted.api(path)).json, chase);
  await steps(restarted.app, [O.six, O.one, O.dot]);
  assert.deepEqual((await restarted.api(path)).json.innings.map((i: { innings: number }) => i.innings), [3]);
});

test('dismissals retain their fielders and bowler in replay, and old wickets keep only their known bowler', async () => {
  const db = await schema();
  const { app, api } = await boot(db);
  const caught = await app.step({ ...O.wicket, kind: 'wicket', dismissal: 'caught' });
  assert.equal(caught.dismissal?.kind, 'caught');
  assert.ok(teamFor(2).players.includes(caught.dismissal!.fielder!));
  assert.notEqual(caught.dismissal!.fielder, caught.bowler);
  const stumped = await app.step({ ...O.wicket, kind: 'wicket', dismissal: 'stumped' });
  assert.deepEqual(stumped.dismissal, { kind: 'stumped', fielder: 'Alyssa Healy' });
  const lbw = await app.step({ ...O.wicket, kind: 'wicket', dismissal: 'lbw' });
  assert.deepEqual(lbw.dismissal, { kind: 'lbw' });
  await app.step(O.noBall);
  const safe = await app.step({ ...O.wicket, kind: 'wicket', dismissal: 'caught' });
  assert.equal(safe.kind, 'runs');
  assert.equal(safe.dismissal, undefined);
  const legacy = await app.step(O.wicket);
  await db.pool.query(`UPDATE deliveries SET payload=(payload::jsonb-'dismissal')::json WHERE seq=$1`, [legacy.seq]);
  const replay = (await api('/api/matches/demo/balls?since=0')).json.balls;
  assert.deepEqual(replay.map((b: { dismissal?: unknown }) => b.dismissal), [caught.dismissal, stumped.dismissal, lbw.dismissal, undefined, undefined, undefined]);
  const { innings: [card] } = (await api(path)).json;
  const wickets = [caught, stumped, lbw, legacy];
  const expected = wickets.map((b, i) => ({ ...(i < 3 ? b.dismissal : undefined), bowler: b.bowler }));
  assert.deepEqual(card.fallOfWickets.map((f: { dismissal: unknown }) => f.dismissal), expected);
  assert.deepEqual(wickets.map(b => card.batting.find((r: { name: string }) => r.name === b.batter).dismissal), expected);
  assert.equal(card.bowling[0].wickets, 4);
});

test('scorecard includes an incoming batter before they face a ball and a bowler before a legal delivery', async () => {
  const { app, api } = await boot(await schema());
  await app.step(O.wide);
  let { innings: [card] } = (await api(path)).json;
  assert.deepEqual(card.bowling[0], { name: 'Darcie Brown', overs: '0.0', maidens: 0, runs: 1, wickets: 0, economy: null });
  await app.step(O.wicket);
  ({ innings: [card] } = (await api(path)).json);
  assert.equal(card.batting[2].name, 'Jemimah Rodrigues');
  assert.equal(card.batting[2].balls, 0);
  assert.equal(card.batting[2].status, 'not-out');
  assert.deepEqual(card.partnerships[1], { wicket: 2, runs: 0, balls: 0, extras: 0, active: true, batters: [
    { name: 'Shafali Verma', runs: 0, balls: 0 }, { name: 'Jemimah Rodrigues', runs: 0, balls: 0 },
  ] });
});

test('scorecard uses deliveries outside the feed window and handles all out and a successful chase', async () => {
  const { app, api } = await boot(await schema(), { maxOvers: 10 });
  await steps(app, [O.noBall, O.wicket, ...Array(41).fill(O.dot), ...Array(10).fill(O.wicket)]);
  const feed = (await api('/api/matches/demo/balls')).json.balls;
  assert.equal(feed.length, 40);
  assert.ok(feed.every((ball: { seq: number }) => ball.seq > 2));
  const { innings: [first] } = (await api(path)).json;
  assert.equal(first.ended, true);
  assert.deepEqual(first.extras, { total: 1, wides: 0, noBalls: 1 });
  assert.equal(first.fallOfWickets.length, 10);
  assert.deepEqual(first.fallOfWickets[0], { wicket: 1, runs: 1, batter: 'Shafali Verma', delivery: '7.1', dismissal: { kind: 'bowled', bowler: 'Sophie Molineux' } });
  assert.equal(first.batting.length, 11);
  assert.equal(first.batting.filter((row: { status: string }) => row.status === 'not-out').length, 1);
  assert.deepEqual(first.yetToBat, []);
  assert.equal(first.partnership, null);
  assert.equal(first.partnerships.length, 10);
  assert.equal(first.partnerships[0].balls, 43);
  assert.equal(first.partnerships[0].extras, 1);
  assert.ok(first.partnerships.every((pair: { active: boolean }) => !pair.active));

  await app.step(O.two);
  const { innings: [, chase] } = (await api(path)).json;
  assert.equal(chase.runs, 2);
  assert.equal(chase.ended, true);
  assert.equal(chase.partnership, null);
  assert.equal(chase.partnerships.length, 1);
  assert.equal(chase.partnerships[0].active, false);
});

test('partnerships track both batters across strike changes and do not add a pair after a final-ball wicket', async () => {
  const { app, api } = await boot(await schema(), { maxOvers: 1 });
  await steps(app, [O.one, O.four, O.wicket, O.one, O.two, O.wicket]);
  const { innings: [card] } = (await api(path)).json;
  assert.equal(card.ended, true);
  assert.deepEqual(card.partnerships, [
    { wicket: 1, runs: 5, balls: 3, extras: 0, active: false, batters: [
      { name: 'Smriti Mandhana', runs: 1, balls: 1 }, { name: 'Shafali Verma', runs: 4, balls: 2 },
    ] },
    { wicket: 2, runs: 3, balls: 3, extras: 0, active: false, batters: [
      { name: 'Smriti Mandhana', runs: 2, balls: 2 }, { name: 'Jemimah Rodrigues', runs: 1, balls: 1 },
    ] },
  ]);
});
