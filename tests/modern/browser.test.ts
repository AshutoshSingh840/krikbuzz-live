import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { ADMIN, O, mockModel, startApp, steps } from './helpers.js';

const dist = fileURLToPath(new URL('../../apps/web/dist/index.html', import.meta.url));
const chrome = process.env.QA_CHROME_PATH || undefined;
const missing = !existsSync(dist) ? 'apps/web/dist missing; run npm run build:web'
  : !existsSync(chrome ?? chromium.executablePath()) ? `No browser at ${chrome ?? chromium.executablePath()}; run npx playwright install chromium or set QA_CHROME_PATH` : null;
if (missing && process.env.CI) throw new Error(missing);
const skip = missing ?? false;

let browser: Browser;
before(async () => { if (!skip) browser = await chromium.launch({ executablePath: chrome, args: ['--disable-background-networking', '--no-proxy-server'] }); });
after(async () => { await browser?.close(); });

async function scenario(fn: (p: Page, ctx: BrowserContext, app: Awaited<ReturnType<typeof startApp>>) => Promise<void>, workers: 'allow' | 'block' = 'block') {
  const app = await startApp({ model: mockModel({ commentary: () => 'A', moderation: () => 'ALLOW', highlights: () => '1,2,3' }).model, maxOvers: 1 });
  const ctx = await browser.newContext({ viewport: { width: 320, height: 740 }, reducedMotion: 'reduce', serviceWorkers: workers });
  ctx.setDefaultTimeout(5000);
  await ctx.route('**/*', route => new URL(route.request().url()).origin === app.base ? route.continue() : route.abort());
  const errors: string[] = [];
  ctx.on('page', page => page.on('pageerror', e => errors.push(e.message)));
  try {
    const page = await ctx.newPage();
    await fn(page, ctx, app);
    assert.deepEqual(errors, []);
  } finally {
    await ctx.close();
    await app.app.close();
  }
}

const live = (p: Page) => p.locator('#conn[data-state="live"]').waitFor();
const text = (p: Page, selector: string, value: string) => p.locator(selector).filter({ hasText: value }).first().waitFor();
async function account(p: Page, email: string, password: string, name?: string) {
  await p.click('#auth-btn');
  if (name) { await p.click('[data-mode="signup"]'); await p.fill('#auth-name', name); }
  await p.fill('#auth-email', email);
  await p.fill('#auth-password', password);
  await p.click('#auth-submit');
}
async function noOverflow(p: Page) {
  const s = await p.evaluate(() => ({ actual: document.documentElement.scrollWidth, width: innerWidth }));
  assert.ok(s.actual <= s.width, `horizontal scroll at ${s.width}px: ${s.actual}`);
}

describe('React browser flows', { skip }, () => {
  test('320px: signup, prediction settlement, live feed, chat across tabs, Ask', { timeout: 60_000 }, () => scenario(async (p, ctx, { app, base }) => {
    await p.goto(base); await live(p); await noOverflow(p);
    await account(p, 'qa-fan@example.test', 'test-fan-password', 'QA Fan');
    await text(p, '#profile-label', 'QA Fan');
    assert.equal(await p.locator('#admin').isVisible(), false);
    await p.locator('input[name="bucket"]').first().check();
    await p.click('#predict button[type=submit]');
    await text(p, '.pr-note', 'Locked in.');
    const viewer = await ctx.newPage();
    await viewer.goto(base); await live(viewer); await viewer.click('#tab-chat');
    await p.click('#tab-chat');
    await p.fill('#chat-input', 'Great game from QA');
    await p.click('#chat-form [type=submit]');
    await text(viewer, '#chat-body', 'Great game from QA');
    await steps(app, [O.four, O.dot, O.dot, O.dot, O.dot, O.dot]);
    await p.click('#tab-board'); await text(p, '#board-body', 'QA Fan'); await text(p, '#board-body', '10');
    await p.click('#tab-feed'); await p.locator('.feed-item[data-seq="6"]').waitFor();
    assert.equal(await p.locator('.feed-item').count(), 6);
    await p.click('#tab-ask'); await p.fill('#ask-input', 'score'); await p.click('#ask-form [type=submit]');
    await text(p, '#ask-body', 'India 4/0 after 1.0 overs.');
    await noOverflow(p);
  }));

  test('duplicate signup error, wrong password, admin simulate and sign-out', { timeout: 60_000 }, () => scenario(async (p, _ctx, { base, api, signup }) => {
    await signup('Taken', 'taken@fan.test');
    await p.goto(base); await live(p);
    await account(p, 'taken@fan.test', 'another-password', 'Taken Again');
    await text(p, '#auth-error', 'already');
    await p.reload(); await live(p);
    await account(p, ADMIN.email, 'wrong-password');
    await text(p, '#auth-error', 'incorrect');
    await p.fill('#auth-password', ADMIN.password); await p.click('#auth-submit');
    await p.locator('#admin').waitFor();
    await p.click('#simulate-btn');
    await p.locator('.feed-item[data-seq="1"]').waitFor();
    const token = await p.evaluate(() => JSON.parse(localStorage.getItem('kb:auth')!).token);
    await p.click('#auth-btn'); await p.click('#sign-out');
    await text(p, '#auth-confirmation', 'signed out');
    assert.equal((await api('/api/matches/demo/simulate', { method: 'POST', token })).status, 401);
    await p.reload(); await live(p); await text(p, '#profile-label', 'Sign in');
  }));

  test('keyboard dialog, tabs, local profile photo and failed sign-out recovery', { timeout: 60_000 }, () => scenario(async (p, _ctx, { base }) => {
    await p.goto(base); await live(p);
    await p.locator('#auth-btn').focus(); await p.keyboard.press('Enter');
    await p.locator('#auth-dialog[open]').waitFor();
    assert.equal(await p.locator('#auth-email').evaluate(el => el === document.activeElement), true);
    await p.keyboard.press('Escape');
    assert.equal(await p.locator('#auth-btn').evaluate(el => el === document.activeElement), true);
    await account(p, 'keyboard@fan.test', 'test-fan-password', 'Keyboard Fan');
    await text(p, '#profile-label', 'Keyboard Fan');
    assert.equal(await p.locator('#auth-btn').evaluate(el => el === document.activeElement), true);
    await p.locator('#tab-feed').focus(); await p.keyboard.press('ArrowRight');
    assert.equal(await p.locator('#tab-chat').getAttribute('aria-selected'), 'true');
    await p.keyboard.press('End');
    assert.equal(await p.locator('#tab-ask').getAttribute('aria-selected'), 'true');
    await p.keyboard.press('Home');
    assert.equal(await p.locator('#tab-feed').getAttribute('aria-selected'), 'true');
    await p.click('#auth-btn');
    await p.locator('#profile-file').setInputFiles({ name: 'bad.txt', mimeType: 'text/plain', buffer: Buffer.from('bad') });
    await text(p, '#profile-picture-status', 'JPG');
    const png = await p.evaluate(() => {
      const canvas = document.createElement('canvas'); canvas.width = canvas.height = 20;
      const ctx = canvas.getContext('2d')!; ctx.fillStyle = 'green'; ctx.fillRect(0, 0, 20, 20);
      return canvas.toDataURL('image/png').split(',')[1];
    });
    await p.locator('#profile-file').setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
    await text(p, '#profile-picture-status', 'Profile picture updated.');
    await p.reload(); await live(p); await p.click('#auth-btn');
    await p.click('#profile-remove'); await text(p, '#profile-picture-status', 'Profile picture removed.');
    assert.equal(await p.locator('#profile-choose').evaluate(el => el === document.activeElement), true);
    await p.route('**/api/auth/logout', route => route.fulfill({ status: 503, json: { error: 'Could not sign out. Try again.' } }));
    await p.click('#sign-out'); await text(p, '#sign-out-error', 'Could not sign out');
    await text(p, '#profile-label', 'Keyboard Fan');
    await p.unroute('**/api/auth/logout'); await p.click('#sign-out');
    await text(p, '#auth-confirmation', 'signed out');
    assert.equal(await p.locator('#auth-btn').evaluate(el => el === document.activeElement), true);
  }));

  test('panel failure Retry clears the warning and restores leaderboard', { timeout: 30_000 }, () => scenario(async (p, _ctx, { base }) => {
    await p.route('**/api/matches/demo/leaderboard', route => route.fulfill({ status: 503, json: { error: 'Temporary leaderboard error' } }));
    await p.goto(base); await live(p); await text(p, '#banner', 'Temporary leaderboard error');
    await p.unroute('**/api/matches/demo/leaderboard');
    await p.locator('#banner').getByRole('button', { name: 'Retry' }).click();
    await p.locator('#banner').waitFor({ state: 'hidden' });
    await p.click('#tab-board'); await noOverflow(p);
  }));

  test('320px: full scorecard opens from the keyboard and follows both innings live', { timeout: 30_000 }, () => scenario(async (p, _ctx, { app, base }) => {
    let requests = 0;
    p.on('request', request => { if (new URL(request.url()).pathname.endsWith('/scorecard')) requests++; });
    await steps(app, [O.four, O.wide, O.wicket, O.six]);
    await p.goto(base); await live(p);
    assert.equal(requests, 0, 'the collapsed card does not fetch its details');
    const card = p.locator('#scorecard');
    const toggle = card.locator('summary');
    await p.route('**/api/matches/demo/scorecard', route => route.fulfill({ status: 503, json: { error: 'Scorecard temporarily unavailable.' } }), { times: 1 });
    await toggle.focus(); await p.keyboard.press('Enter');
    await card.getByRole('button', { name: 'Retry' }).click();
    const india = card.getByRole('table', { name: 'India batting' });
    await india.locator('tr[data-status=out]').filter({ hasText: 'Smriti Mandhana' }).waitFor();
    await card.getByRole('table', { name: 'Australia bowling' }).getByRole('row', { name: /Darcie Brown/ }).waitFor();
    await card.getByText('Fall of wickets', { exact: true }).waitFor();
    await noOverflow(p);
    await steps(app, [O.dot, O.dot, O.dot]);
    await text(p, '.sb-status', 'Innings break');
    await text(p, '.os-label', 'Complete');
    assert.equal(await p.locator('.sb-crease').count(), 0);
    await app.step(O.six);
    await text(p, '.sb-other', '11/1');
    await text(p, '.sb-chase', 'Need 6 from 5 balls');
    const australia = card.getByRole('table', { name: 'Australia batting' });
    await australia.getByRole('row', { name: /Alyssa Healy/ }).waitFor();
    const innings = card.getByRole('group', { name: 'Innings' });
    await innings.getByRole('button', { name: /IND/ }).click();
    await india.locator('tr[data-status=out]').filter({ hasText: 'Smriti Mandhana' }).waitFor();
    await noOverflow(p);
    await p.setViewportSize({ width: 1360, height: 900 });
    await innings.getByRole('button', { name: /AUS/ }).click();
    await australia.getByRole('row', { name: /Alyssa Healy/ }).waitFor();
    await noOverflow(p);
    await steps(app, [O.dot, O.dot, O.dot, O.dot, O.dot]);
    await text(p, '.sb-result', 'India won by 5 runs.');
    await app.step(O.one);
    await text(p, '.sb-kicker', 'Innings 1');
    await india.locator('tr[data-status=not-out]').filter({ hasText: 'Smriti Mandhana' }).waitFor();
    await innings.waitFor({ state: 'hidden' });
  }));

  test('service worker reloads a saved scoreboard offline and reconnects without duplicate deliveries', { timeout: 60_000 }, () => scenario(async (p, ctx, { app, base }) => {
    await p.goto(base); await live(p);
    await app.step(O.four);
    await p.locator('.feed-item[data-seq="1"]').waitFor();
    await p.waitForFunction(() => !!navigator.serviceWorker.controller && !!localStorage.getItem('kb:snapshot:v1'));
    await p.waitForFunction(() => JSON.parse(localStorage.getItem('kb:snapshot:v1')!).lastSeq === 1);
    await ctx.setOffline(true);
    await p.reload(); await text(p, '#banner', 'Offline');
    await p.locator('.feed-item[data-seq="1"]').waitFor();
    await app.step(O.one); await app.step(O.wicket);
    await ctx.setOffline(false); await live(p);
    await p.locator('.feed-item[data-seq="3"]').waitFor();
    assert.deepEqual(await p.locator('.feed-item').evaluateAll(rows => rows.map(row => Number((row as HTMLElement).dataset.seq))), [3, 2, 1]);
    await p.locator('#banner').waitFor({ state: 'hidden' });
  }, 'allow'));

});
