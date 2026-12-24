import assert from 'node:assert/strict';
import { test } from 'node:test';
import { teams } from '../../apps/api/src/cricket.js';
import { selectPlayerOfMatch, type MatchDelivery } from '../../apps/api/src/player-of-match.js';
import { O, boot, connect, schema, steps } from './helpers.js';

const matchPath = '/api/matches';

test('squads use the simulator’s playing XI in batting order and name both roles', async () => {
  const { app, api } = await boot(await schema());
  const { matches: [match] } = (await api(matchPath)).json;
  assert.deepEqual(match.teams, teams);
  assert.equal(match.playerOfMatch, null);
  for (const team of teams) {
    assert.equal(new Set(team.players).size, 11);
    assert.ok(team.players.includes(team.captain) && team.players.includes(team.keeper));
  }
  const ball = await app.step(O.four);
  assert.equal(ball.batter, match.teams[0].players[0]);
  assert.equal(ball.bowler, match.teams[1].players[10]);
});

test('venue and toss are available before play; round start comes from the first delivery and survives replay', async () => {
  const db = await schema();
  const first = await boot(db, { maxOvers: 1 });
  const snapshot = async (server = first) => (await server.api(matchPath)).json.matches[0];
  const before = await snapshot();
  assert.equal(before.seq, 0);
  assert.equal(before.venue.stadium, 'Wankhede Stadium');
  assert.equal(before.venue.capacity, 33108);
  assert.equal(before.venue.timeZone, 'Asia/Kolkata');
  assert.deepEqual(before.roundInfo, {
    openingInnings: 1, startedAt: null,
    toss: { caller: 'Alyssa Healy', callerTeam: 'AUS', call: 'heads', landed: 'tails', winner: 'IND', decision: 'bat' },
  });
  const opening = await first.app.step(O.wide);
  assert.equal(opening.seq, 1, 'the toss does not consume a delivery sequence');
  assert.deepEqual(opening.roundInfo, { ...before.roundInfo, startedAt: opening.createdAt });
  const next = await first.app.step(O.dot);
  assert.equal(next.roundInfo, undefined, 'a wide still counts as the opening delivery');
  await steps(first.app, Array(5).fill(O.dot));
  const final = await first.app.step(O.two);
  assert.ok(final.result);
  assert.deepEqual((await snapshot()).roundInfo, opening.roundInfo);
  const reset = await first.app.step(O.dot);
  assert.deepEqual(reset.roundInfo, {
    openingInnings: 3, startedAt: reset.createdAt,
    toss: { ...before.roundInfo.toss, landed: 'heads', winner: 'AUS', decision: 'bowl' },
  });
  assert.equal(reset.score.team, 'IND');
  assert.deepEqual((await first.api(`/api/matches/demo/balls?since=${final.seq}`)).json.balls[0].roundInfo, reset.roundInfo);
  await first.app.close();
  const restarted = await boot(db, { maxOvers: 1 });
  assert.deepEqual((await snapshot(restarted)).roundInfo, reset.roundInfo);
  await db.pool.query(`UPDATE deliveries SET payload=(payload::jsonb-'roundInfo')::json WHERE seq=$1`, [reset.seq]);
  assert.deepEqual((await snapshot(restarted)).roundInfo, reset.roundInfo);
});

test('the final ball can decide the award, which survives replay, restart and legacy records', async () => {
  const db = await schema();
  const first = await boot(db, { maxOvers: 1 });
  await steps(first.app, [O.six, O.six, O.six, O.six, O.dot, O.dot]);
  assert.equal((await first.api(matchPath)).json.matches[0].playerOfMatch, null);
  const live = connect(first.wsUrl(6));
  try {
    await live.ready;
    await steps(first.app, [O.wicket, O.wide, O.noBall, O.wicket, O.dot, O.dot, O.dot]);
    const final = await first.app.step(O.wicket);
    // The free-hit attempt was a dot; the final wicket raises Patil from 20 to 40 points, ahead of 24 runs.
    const expected = { name: 'Shreyanka Patil', team: 'IND', runs: 0, wickets: 2, points: 40 };
    assert.deepEqual(final.playerOfMatch, expected);
    assert.deepEqual((await live.waitFor(b => b.type === 'ball' && b.seq === final.seq)).playerOfMatch, expected);
    assert.deepEqual((await first.api(`/api/matches/demo/balls?since=${final.seq - 1}`)).json.balls[0].playerOfMatch, expected);
    assert.deepEqual((await first.api(matchPath)).json.matches[0].playerOfMatch, expected);

    await first.app.close();
    const restarted = await boot(db, { maxOvers: 1 });
    assert.deepEqual((await restarted.api(matchPath)).json.matches[0].playerOfMatch, expected);
    await db.pool.query(`UPDATE deliveries SET payload=(payload::jsonb-'playerOfMatch')::json WHERE seq=$1`, [final.seq]);
    assert.deepEqual((await restarted.api(matchPath)).json.matches[0].playerOfMatch, expected);

    await restarted.app.step(O.one);
    assert.equal((await restarted.api(matchPath)).json.matches[0].playerOfMatch, null);
    await steps(restarted.app, Array(5).fill(O.dot));
    const next = await restarted.app.step(O.two);
    assert.deepEqual(next.playerOfMatch, { name: 'Alyssa Healy', team: 'AUS', runs: 2, wickets: 0, points: 2 });
  } finally { live.ws.close(); }
});

test('a tied round with no runs off the bat or wickets has no award', async () => {
  const { app, api } = await boot(await schema(), { maxOvers: 1 });
  await steps(app, [O.wide, ...Array(6).fill(O.dot), O.wide, ...Array(5).fill(O.dot)]);
  const final = await app.step(O.dot);
  assert.match(final.result!, /tied/);
  assert.equal(final.playerOfMatch, null);
  assert.equal((await api(matchPath)).json.matches[0].playerOfMatch, null);
});

test('award combines batting and bowling by player and resolves tied points consistently', () => {
  const runs = (batter: string, innings: number, batRuns: number): MatchDelivery => ({ batter, innings, batRuns, bowler: 'Bowler', kind: 'runs' });
  const wicket = (bowler: string): MatchDelivery => ({ batter: 'Batter', innings: 2, batRuns: 0, bowler, kind: 'wicket' });
  const ledger = [runs('Deepti Sharma', 1, 6), runs('Renuka Singh', 1, 6), runs('Alyssa Healy', 2, 26), wicket('Renuka Singh'), wicket('Deepti Sharma')];
  const expected = { name: 'Deepti Sharma', team: 'IND', runs: 6, wickets: 1, points: 26 };
  assert.deepEqual(selectPlayerOfMatch(ledger), expected);
  assert.deepEqual(selectPlayerOfMatch(ledger.toReversed()), expected);
});

for (const { overs, maxOvers, label } of [
  { overs: 5, maxOvers: undefined, label: 'default five-over' },
  { overs: 20, maxOvers: 20, label: 'explicit 20-over' },
]) {
  test(`${label} match counts only legal balls, closes the last pick, and rolls over after both innings`, async () => {
    const { app, api } = await boot(await schema(), { maxOvers });
    assert.equal((await api(matchPath)).json.matches[0].maxOvers, overs);
    const legalLimit = overs * 6;
    const lastOver = overs - 1;

    await steps(app, Array(legalLimit - 6).fill(O.one));
    const beforeLastOver = (await api(matchPath)).json.matches[0];
    assert.equal(beforeLastOver.score.overs, `${lastOver}.0`);
    assert.deepEqual(beforeLastOver.prediction, { innings: 1, over: lastOver, open: true });

    await steps(app, Array(5).fill(O.one));
    const wide = await app.step(O.wide);
    assert.equal(wide.delivery, `${lastOver}.6wd`);
    assert.equal(wide.score.legal, legalLimit - 1);
    assert.equal(wide.score.ended, false);
    assert.equal(wide.prediction.open, false, 'no prediction beyond the innings limit');

    const firstEnd = await app.step(O.one);
    assert.equal(firstEnd.delivery, `${lastOver}.6`);
    assert.equal(firstEnd.score.overs, `${overs}.0`);
    assert.equal(firstEnd.score.ended, true);
    assert.deepEqual(firstEnd.prediction, { innings: 2, over: 0, open: true });

    const startChase = await app.step(O.dot);
    assert.equal(startChase.delivery, '0.1');
    assert.equal(startChase.score.target, legalLimit + 2);
    await steps(app, Array(legalLimit - 2).fill(O.dot));
    const chaseExtra = await app.step(O.noBall);
    assert.equal(chaseExtra.score.legal, legalLimit - 1);
    assert.equal(chaseExtra.result, null);
    const finish = await app.step(O.dot);
    assert.equal(finish.score.overs, `${overs}.0`);
    assert.equal(finish.result, `India won by ${legalLimit} runs.`);

    const card = (await api('/api/matches/demo/scorecard')).json;
    assert.deepEqual(card.innings.map((i: { overs: string }) => i.overs), [`${overs}.0`, `${overs}.0`]);
    const next = await app.step(O.dot);
    assert.equal(next.innings, 3);
    assert.equal(next.delivery, '0.1');
    assert.equal(next.result, null);
  });
}
