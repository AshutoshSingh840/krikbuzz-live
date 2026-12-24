import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { bucketFor, deliver, initial, overs, pointsFor, rate, roll, teamFor, type State } from '../../apps/api/src/cricket.js';
const O = {
  dot: { bat: 0, extra: 0, kind: 'runs' },
  one: { bat: 1, extra: 0, kind: 'runs' },
  two: { bat: 2, extra: 0, kind: 'runs' },
  four: { bat: 4, extra: 0, kind: 'runs' },
  six: { bat: 6, extra: 0, kind: 'runs' },
  wide: { bat: 0, extra: 1, kind: 'wide' },
  noBall: { bat: 0, extra: 1, kind: 'no-ball' },
  wicket: { bat: 0, extra: 0, kind: 'wicket' },
} as const;

const play = (outs: (typeof O)[keyof typeof O][], s: State = initial(), target: number | null = null, maxOvers = 5) => {
  const results = [];
  for (const o of outs) { const r = deliver(s, o, target, maxOvers); results.push(r); s = r.state; }
  return { s, results };
};

describe('cricket rules', () => {
  test('helpers: buckets, points, overs, run rate', () => {
    assert.deepEqual([0, 5, 6, 10, 11, 36].map(bucketFor), [0, 0, 1, 1, 2, 2]);
    assert.deepEqual([pointsFor(1, 1), pointsFor(0, 1), pointsFor(2, 1), pointsFor(0, 2)], [10, 3, 3, 0]);
    assert.deepEqual([overs(0), overs(5), overs(6), overs(13)], ['0.0', '0.5', '1.0', '2.1']);
    assert.deepEqual([rate(0, 0), rate(10, 6), rate(7, 4)], [0, 10, 10.5]);
    assert.equal(teamFor(1).code, 'IND');
    assert.equal(teamFor(2).code, 'AUS');
    assert.equal(teamFor(3).code, 'IND');
  });

  test('roll only produces valid outcomes', () => {
    for (let i = 0; i < 500; i++) {
      const o = roll();
      assert.ok(['runs', 'wide', 'no-ball', 'wicket'].includes(o.kind));
      assert.equal(o.extra === 1, o.kind === 'wide' || o.kind === 'no-ball');
    }
  });

  test('odd runs rotate strike, even runs do not', () => {
    const a = deliver(initial(), O.one, null, 5).state;
    assert.deepEqual([a.striker, a.partner], [1, 0]);
    const b = deliver(initial(), O.two, null, 5).state;
    assert.deepEqual([b.striker, b.partner], [0, 1]);
  });

  test('end of over rotates strike; odd run off last ball keeps striker', () => {
    assert.equal(play([O.dot, O.dot, O.dot, O.dot, O.dot, O.dot]).s.striker, 1);
    assert.equal(play([O.dot, O.dot, O.dot, O.dot, O.dot, O.one]).s.striker, 0);
  });

  test('wides and no-balls add one extra, are not legal, and do not advance the over', () => {
    const { s, results } = play([O.wide, O.noBall]);
    assert.equal(s.legal, 0);
    assert.equal(s.runs, 2);
    assert.deepEqual(results.map(r => r.delivery), ['0.1wd', '0.1nb']);
    assert.equal(results.every(r => !r.legal), true);
  });

  test('delivery labels use zero-based over and 1-based ball', () => {
    const { results } = play([O.dot, O.dot, O.dot, O.dot, O.dot, O.dot, O.dot]);
    assert.deepEqual(results.map(r => r.delivery), ['0.1', '0.2', '0.3', '0.4', '0.5', '0.6', '1.1']);
    assert.deepEqual(results.map(r => r.over), [0, 0, 0, 0, 0, 0, 1]);
  });

  test('no-ball grants a free hit; a wicket on a free hit becomes a dot ball', () => {
    const { s, results } = play([O.noBall, O.wicket]);
    assert.equal(results[0].state.freeHit, true);
    assert.equal(results[1].shot.kind, 'runs');
    assert.equal(s.wickets, 0);
    assert.equal(s.freeHit, false);
  });

  test('free hit carries across a wide', () => {
    const { s, results } = play([O.noBall, O.wide, O.wicket]);
    assert.equal(results[1].state.freeHit, true);
    assert.equal(s.wickets, 0);
  });

  test('wicket brings next batter to the strike', () => {
    const s = deliver(initial(), O.wicket, null, 5).state;
    assert.deepEqual([s.striker, s.partner, s.next, s.wickets], [2, 1, 3, 1]);
  });

  test('wicket on last ball of the over puts the new batter at non-striker end', () => {
    const s = play([O.dot, O.dot, O.dot, O.dot, O.dot, O.wicket]).s;
    assert.deepEqual([s.striker, s.partner], [1, 2]);
  });

  test('innings ends at 10 wickets', () => {
    const { s, results } = play(Array(10).fill(O.wicket), initial(), null, 50);
    assert.equal(s.ended, true);
    assert.equal(s.wickets, 10);
    assert.equal(results.at(-1)!.settled, 0);
    assert.equal(results.at(-1)!.state.striker, results.at(-2)!.state.striker);
    assert.throws(() => deliver(s, O.dot, null, 50), /Innings ended/);
  });

  test('innings ends after maxOvers legal deliveries; over settles with its runs', () => {
    const { s, results } = play([O.four, O.wide, O.dot, O.dot, O.dot, O.dot, O.six], initial(), null, 1);
    assert.equal(s.ended, true);
    assert.equal(s.legal, 6);
    assert.equal(results.at(-1)!.settled, 11);
    assert.equal(results.slice(0, -1).every(r => r.settled === null), true);
  });

  test('chase ends as soon as target is reached and settles the partial over', () => {
    const { s, results } = play([O.four, O.six], initial(2), 10, 5);
    assert.equal(s.ended, true);
    assert.equal(s.legal, 2);
    assert.equal(results.at(-1)!.settled, 10);
  });

  test('overRuns resets after each completed over', () => {
    const { s, results } = play([O.four, O.dot, O.dot, O.dot, O.dot, O.dot, O.one]);
    assert.equal(results[5].settled, 4);
    assert.equal(s.overRuns, 1);
    assert.equal(s.overStarted, true);
  });

  test('deliver does not mutate the previous state', () => {
    const prev = initial();
    const copy = { ...prev };
    deliver(prev, O.six, null, 5);
    assert.deepEqual(prev, copy);
  });
});
