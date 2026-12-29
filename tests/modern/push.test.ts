import assert from 'node:assert/strict';
import { createECDH, randomBytes } from 'node:crypto';
import { describe, test } from 'node:test';
import webpush from 'web-push';
import type { SendPush } from '../../apps/api/src/push.js';
import { O, startApp, tick, until } from './helpers.js';

const vapid = { ...webpush.generateVAPIDKeys(), subject: 'mailto:alerts@krikbuzz.test' };

function browserSub(endpoint = `https://fcm.googleapis.com/fcm/send/${randomBytes(12).toString('hex')}`) {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return { endpoint, expirationTime: null, keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') } };
}

function fakeSender(fail = false) {
  const sent: { endpoint: string; payload: any; options: any }[] = [];
  const send: SendPush = async (target, payload, options) => {
    sent.push({ endpoint: target.endpoint, payload: JSON.parse(payload), options });
    if (fail) throw Object.assign(new Error('push failed'), { statusCode: 500 });
    return { statusCode: 201 };
  };
  return { send, sent };
}

describe('wicket push with an injected sender', () => {
  test('signed-in fans opt in and receive one alert per committed wicket, then stop after opting out', async () => {
    const sender = fakeSender();
    const { app, api, signup } = await startApp({ vapid, sendPush: sender.send });
    assert.deepEqual((await api('/api/push/key')).json, { publicKey: vapid.publicKey });
    const sub = browserSub();
    assert.equal((await api('/api/push/subscribe', { body: { subscription: sub } })).status, 401);
    const { token } = await signup('Asha');
    for (const endpoint of ['https://169.254.169.254/x', 'http://fcm.googleapis.com/fcm/send/x', 'https://localhost/x', 'https://fcm.googleapis.com.evil.test/x'])
      assert.equal((await api('/api/push/subscribe', { token, body: { subscription: { ...sub, endpoint } } })).status, 400, endpoint);
    const ok = await api('/api/push/subscribe', { token, body: { subscription: sub } });
    assert.equal(ok.status, 201);
    assert.equal(ok.json.subscribed, true);

    await app.step(O.four);
    await app.step(O.noBall);
    assert.equal((await app.step(O.wicket)).kind, 'runs', 'free hit wicket is not a dismissal');
    await tick(50);
    assert.equal(sender.sent.length, 0);

    const first = await app.step({ ...O.wicket, kind: 'wicket', dismissal: 'stumped' });
    await until(() => sender.sent.length === 1);
    assert.equal(sender.sent[0].endpoint, sub.endpoint);
    assert.partialDeepStrictEqual(sender.sent[0].payload, { tag: `wicket-${first.seq}`, url: '/', seq: first.seq });
    assert.match(sender.sent[0].payload.title, /^Wicket! IND \d+\/1$/);
    assert.match(sender.sent[0].payload.body, new RegExp(`${first.batter} is out, stumped by Alyssa Healy off ${first.bowler}`));
    assert.partialDeepStrictEqual(sender.sent[0].options, { urgency: 'high', vapidDetails: vapid });

    const second = await app.step(O.wicket);
    await until(() => sender.sent.length === 2);
    assert.deepEqual(sender.sent.map(s => s.payload.seq), [first.seq, second.seq]);

    const off = await api('/api/push/unsubscribe', { token, body: { endpoint: sub.endpoint } });
    assert.deepEqual(off.json, { subscribed: false });
    await app.step(O.wicket);
    await tick(50);
    assert.equal(sender.sent.length, 2);
  });

  test('another fan cannot remove a subscription they do not own', async () => {
    const sender = fakeSender();
    const { app, api, signup } = await startApp({ vapid, sendPush: sender.send });
    const sub = browserSub();
    const owner = await signup('Owner'), other = await signup('Other');
    assert.equal((await api('/api/push/subscribe', { token: owner.token, body: { subscription: sub } })).status, 201);
    await api('/api/push/unsubscribe', { token: other.token, body: { endpoint: sub.endpoint } });
    await app.step(O.wicket);
    await until(() => sender.sent.length === 1);
  });

  test('a failing sender never breaks ball commits', async () => {
    const sender = fakeSender(true);
    const { app, api, signup } = await startApp({ vapid, sendPush: sender.send });
    const { token } = await signup('Fails');
    await api('/api/push/subscribe', { token, body: { subscription: browserSub() } });
    const orig = console.error; console.error = () => {};
    try {
      assert.equal((await app.step(O.wicket)).seq, 1);
      await until(() => sender.sent.length === 1);
      assert.equal((await app.step(O.one)).seq, 2);
      assert.equal((await api('/api/health')).status, 200);
    } finally { console.error = orig; }
  });

  test('without VAPID the key is null, opt-in is unavailable and nothing is sent', async () => {
    const sender = fakeSender();
    const { app, api, signup } = await startApp({ sendPush: sender.send });
    assert.deepEqual((await api('/api/push/key')).json, { publicKey: null });
    const { token } = await signup('Ravi');
    const r = await api('/api/push/subscribe', { token, body: { subscription: browserSub() } });
    assert.ok([404, 503].includes(r.status), `got ${r.status}`);
    await app.step(O.wicket);
    await tick(50);
    assert.equal(sender.sent.length, 0);
  });
});
