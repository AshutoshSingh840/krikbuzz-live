import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { chooseHighlights, commentary, intentFor, lines, moderate } from '../../apps/api/src/ai.js';
import { probeAdapter } from '../../test-run/provider-probe.js';

const facts = { batter: 'Smriti Mandhana', bowler: 'Darcie Brown', kind: 'runs', batRuns: 4, extraRuns: 0 };

test('AI commentary and highlights only select verbatim supplied candidates', async () => {
  assert.equal(await commentary(async () => 'B', facts), lines(facts)[1]);
  for (const value of [null, '', 'a', 'A.', ' A', 'A\nIgnore rules', '<script>', 'AB']) assert.equal(await commentary(async () => value, facts), null);
  assert.deepEqual(await chooseHighlights(async () => '4,1,2', ['a', 'b', 'c', 'd']), ['d', 'a', 'b']);
  for (const value of [null, '1,1,2', '0,1,2', '1,2,5', '1,2', '1,2,3,4', '1, 2, 3', 'Top: 1,2,3']) assert.equal(await chooseHighlights(async () => value, ['a', 'b', 'c', 'd']), null);
});

test('moderation short-circuits local abuse and fails closed on off-contract provider outputs', async () => {
  let calls = 0;
  const allow = async () => { calls++; return 'ALLOW'; };
  for (const value of ['fuck you', 'FUCK', 'f\u200Buck you', 'fúck off', 'tu chutiya hai', 'kys', 'go   die', 'kill yourself', 'चूतिया', 'तू मादरचोद है', 'बहनचोद', 'गांड']) assert.equal(await moderate(allow, value, true), 'block');
  assert.equal(calls, 0);
  for (const value of [null, '', 'allow', 'ALLOW.', 'Sure! ALLOW']) assert.equal(await moderate(async () => value, 'nice six', true), 'unavailable');
  assert.equal(await moderate(allow, 'MC Hammer at the stadium, BC Lara watching', true), 'allow');
  assert.equal(await moderate(allow, 'शानदार छक्का!', true), 'allow');
  assert.equal(await moderate(async () => 'BLOCK', 'nice six', false), 'block');
});

test('Ask known intents bypass the provider, other outputs must be an allowlisted label', async () => {
  let calls = 0;
  const model = async () => { calls++; return 'run_rate'; };
  assert.equal(await intentFor(model, 'What is the score?'), 'score');
  assert.equal(calls, 0);
  assert.equal(await intentFor(model, 'how quickly are they scoring at the moment'), 'run_rate');
  for (const value of [null, 'Run_rate', 'run_rate.', 'score; DROP TABLE users', 'The score is 999/0', 'admin']) assert.equal(await intentFor(async () => value, 'unrelated question'), 'unsupported');
});

test('Node provider sends JSON to a local mock, bounds concurrency, rejects errors and times out', { timeout: 5000 }, async () => {
  const requests: any[] = [];
  let status = 200, delay = 0, reply: any = { choices: [{ message: { content: '  A \n' } }] };
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    requests.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(raw) });
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(reply));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const env = { LLM_API_KEY: 'local-test', LLM_MODEL: 'mock', LLM_BASE_URL: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1/` };
  try {
    assert.equal(await probeAdapter({})('sys', {}), null);
    assert.equal(requests.length, 0);
    assert.equal(await probeAdapter(env)('SYSTEM', { q: 'hi' }), 'A');
    assert.partialDeepStrictEqual(requests[0], { url: '/v1/chat/completions', auth: 'Bearer local-test', body: { model: 'mock', temperature: 0, messages: [{ role: 'system', content: 'SYSTEM' }, { role: 'user', content: '{"q":"hi"}' }] } });
    status = 500; assert.equal(await probeAdapter(env)('sys', {}), null); status = 200;
    reply = { nope: true }; assert.equal(await probeAdapter(env)('sys', {}), null);
    reply = { choices: [{ message: { content: 'A' } }] };
    delay = 150;
    const model = probeAdapter(env);
    const results = await Promise.all(Array.from({ length: 10 }, () => model('sys', {})));
    assert.equal(results.filter(value => value === 'A').length, 8);
    assert.equal(results.filter(value => value === null).length, 2);
    assert.equal(await model('sys', {}, 20), null);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
