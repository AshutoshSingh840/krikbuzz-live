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

async function scenario(fn: (p: Page, ctx: BrowserContext, app: Awaited<ReturnType<typeof startApp>>) => Promise<void>, workers: 'allow' | 'block' = 'block', maxOvers = 1) {
  const app = await startApp({ model: mockModel({ commentary: () => 'A', moderation: () => 'ALLOW', highlights: () => '1,2,3' }).model, maxOvers });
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

const themeToggle = (p: Page) => p.getByRole('button', { name: /^Switch to (light|dark) mode$/ });
const themeAction = (p: Page) => themeToggle(p).getAttribute('aria-label');

async function checkHeaderActions(p: Page, alerts: boolean, widths: number[]) {
  for (const width of widths) {
    await p.setViewportSize({ width, height: 740 });
    const auth = await p.locator('#auth-btn').boundingBox();
    const theme = await themeToggle(p).boundingBox();
    const push = await p.locator('#push-btn').boundingBox();
    assert.ok(auth && theme, `both main header actions visible at ${width}px`);
    assert.equal(Boolean(push), alerts);
    assert.equal(theme.width, 44, 'theme target is square');
    if (push) assert.equal(push.width, 44, 'alert target is square');
    const gap = width <= 470 ? 2 : 6;
    for (const [left, right] of push ? [[push, theme], [theme, auth]] : [[theme, auth]]) {
      assert.equal(left.height, 44);
      assert.equal(right.height, 44);
      assert.ok(Math.abs(left.y - right.y) < 0.5, `controls share one centreline at ${width}px`);
      assert.ok(Math.abs(right.x - (left.x + left.width) - gap) < 0.5, `consistent gap at ${width}px`);
    }
    const inset = width <= 470 ? 12 : 16;
    const identity = await p.locator('.mh-identity').boundingBox();
    assert.ok(identity && identity.x + identity.width < (push ?? theme).x, `identity and actions do not overlap at ${width}px`);
    assert.ok(auth.x + auth.width <= width - inset, `actions respect the header inset at ${width}px`);
    const header = await p.locator('.masthead').boundingBox();
    const tabOffset = await p.locator('.tabs').evaluate(el => parseFloat(getComputedStyle(el).top));
    assert.equal(tabOffset, header?.height, `sticky tabs sit below the header at ${width}px`);
    await noOverflow(p);
  }
}
const backgroundColor = (p: Page, selector: string) => p.locator(selector).evaluate(el => getComputedStyle(el).backgroundColor);
const canvasColor = (p: Page) => backgroundColor(p, 'body');

describe('React browser flows', { skip }, () => {
  test('320px: device theme, keyboard toggle, saved override and tab sync', { timeout: 30_000 }, () => scenario(async (p, ctx, { base }) => {
    await p.emulateMedia({ colorScheme: 'light' });
    const response = await p.goto(base);
    assert.match(response?.headers()['content-security-policy'] ?? '', /script-src 'self'; style-src 'self';/);
    await live(p);
    const theme = themeToggle(p);
    assert.equal(await p.locator('#profile-label').evaluate(el => el.scrollWidth <= el.clientWidth), true, 'Sign in is not truncated at 320px');
    assert.equal(await themeAction(p), 'Switch to dark mode');
    await checkHeaderActions(p, false, [1440, 601, 600, 320]);
    const light = await canvasColor(p);
    assert.equal(light, 'rgb(247, 243, 236)');
    assert.equal(await backgroundColor(p, '.masthead'), 'rgb(255, 253, 249)', 'Chalk masthead');
    const resolution = () => p.locator('html').getAttribute('data-theme');
    assert.equal(await resolution(), null);
    await p.emulateMedia({ colorScheme: 'dark' });
    await p.getByRole('button', { name: 'Switch to light mode' }).waitFor();
    const dark = await canvasColor(p);
    assert.equal(dark, 'rgb(14, 21, 37)', 'Midnight Navy page');
    assert.equal(await backgroundColor(p, '.fixture'), 'rgb(26, 37, 57)', 'Midnight Navy card');
    assert.equal(await backgroundColor(p, '#tablist'), 'rgb(39, 53, 75)', 'Midnight Navy raised surface');
    assert.equal(await backgroundColor(p, '.masthead'), 'rgb(26, 37, 57)', 'Midnight Navy masthead');
    assert.equal(await backgroundColor(p, '#scoreboard'), 'rgb(22, 24, 27)', 'scoreboard stays charcoal');
    await noOverflow(p);

    const second = await ctx.newPage();
    await second.emulateMedia({ colorScheme: 'dark' });
    await second.goto(base);
    await themeToggle(second).waitFor();
    await p.locator('#auth-btn').focus();
    await p.keyboard.press('Shift+Tab');
    assert.equal(await theme.evaluate(el => el === document.activeElement && getComputedStyle(el).outlineStyle === 'solid'), true);
    await p.keyboard.press('Space');
    assert.equal(await themeAction(p), 'Switch to dark mode');
    assert.equal(await resolution(), 'light');
    assert.equal(await canvasColor(p), light);
    await second.locator('html[data-theme="light"]').waitFor();
    await second.getByRole('button', { name: 'Switch to dark mode' }).waitFor();

    await theme.click();
    await p.emulateMedia({ colorScheme: 'light' });
    assert.equal(await canvasColor(p), dark);
    // Hold the React bundle to verify the saved override before the app can render.
    let release!: () => void;
    const blocked = new Promise<void>(resolve => { release = resolve; });
    await p.route('**/assets/*.js', async route => { await blocked; await route.continue(); }, { times: 1 });
    try {
      await p.reload({ waitUntil: 'commit' });
      await p.waitForFunction(() => document.documentElement.dataset.theme === 'dark' && document.styleSheets.length > 0);
      assert.equal(await theme.count(), 0);
      assert.equal(await canvasColor(p), dark);
    } finally { release(); }
    await live(p);
    assert.equal(await themeAction(p), 'Switch to light mode');
    await second.evaluate(() => localStorage.removeItem('kb:theme'));
    await p.locator('html:not([data-theme])').waitFor();
    assert.equal(await themeAction(p), 'Switch to dark mode');
    assert.equal(await canvasColor(p), light);
    await second.close();
  }));

  test('ink-blot reveal runs both ways, preserves focus and falls back instantly', { timeout: 30_000 }, () => scenario(async (p, _ctx, { base }) => {
    await p.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference' });
    const mask = p.waitForResponse(response => new URL(response.url()).pathname === '/theme-ink.svg');
    await p.goto(base); await live(p);
    assert.equal((await mask).ok(), true);
    const theme = themeToggle(p);
    await theme.focus();
    const root = p.locator('html');
    const ink = p.locator('html.vt-ink');
    // Listen before tapping so a slow CI worker cannot miss animationstart.
    await p.evaluate(() => {
      document.addEventListener('animationstart', event => {
        if (event.animationName !== 'theme-ink-reveal' || event.pseudoElement !== '::view-transition-new(root)') return;
        const root = document.documentElement;
        const mask = getComputedStyle(root, event.pseudoElement).maskImage;
        if (mask.includes('/theme-ink.svg')) root.setAttribute('data-ink-observed', root.dataset.theme ?? 'system');
      });
    });
    for (const [next, rgb] of [['dark', 'rgb(14, 21, 37)'], ['light', 'rgb(247, 243, 236)']]) {
      await theme.click();
      await p.locator(`html[data-ink-observed="${next}"]`).waitFor();
      await ink.waitFor({ state: 'detached' });
      assert.equal(await root.getAttribute('data-theme'), next);
      assert.equal(await themeAction(p), next === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
      assert.equal(await canvasColor(p), rgb);
      assert.equal(await theme.evaluate(el => el === document.activeElement), true);
    }
    assert.equal(await root.evaluate(el => el.style.getPropertyValue('--ink-diameter')), '');

    // Two taps in one event turn must return to light, even before the first snapshot.
    await theme.evaluate(el => {
      if (!(el instanceof HTMLButtonElement)) throw new Error('Theme toggle is not a button');
      el.click();
      el.click();
    });
    assert.equal(await root.getAttribute('data-theme'), 'light');
    assert.equal(await canvasColor(p), 'rgb(247, 243, 236)');
    assert.equal(await ink.count(), 0);
    assert.equal(await themeAction(p), 'Switch to dark mode');

    // Under reduced motion the browser must not dispatch another reveal animation.
    await p.evaluate(() => document.documentElement.removeAttribute('data-ink-observed'));
    await p.emulateMedia({ reducedMotion: 'reduce' });
    await theme.click();
    assert.equal(await canvasColor(p), 'rgb(14, 21, 37)');
    assert.equal(await ink.count(), 0);
    assert.equal(await root.getAttribute('data-ink-observed'), null);
    await p.evaluate(() => Object.defineProperty(document, 'startViewTransition', { value: undefined }));
    await p.emulateMedia({ reducedMotion: 'no-preference' });
    await theme.click();
    assert.equal(await canvasColor(p), 'rgb(247, 243, 236)');
    assert.equal(await ink.count(), 0);
    assert.equal(await p.evaluate(() => localStorage.getItem('kb:theme')), 'light');
  }));

  test('appearance remains usable with invalid or unavailable storage', { timeout: 30_000 }, () => scenario(async (p, _ctx, { base }) => {
    await p.emulateMedia({ colorScheme: 'dark' });
    await p.goto(base); await live(p);
    const dark = await canvasColor(p);
    await p.evaluate(() => localStorage.setItem('kb:theme', 'invalid'));
    await p.reload(); await live(p);
    assert.equal(await themeAction(p), 'Switch to light mode');
    assert.equal(await canvasColor(p), dark);
    await p.addInitScript(() => Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Storage disabled', 'SecurityError'); } }));
    await p.reload(); await live(p);
    assert.equal(await canvasColor(p), dark);
    await themeToggle(p).click();
    assert.equal(await themeAction(p), 'Switch to dark mode');
    assert.notEqual(await canvasColor(p), dark);
    await p.reload(); await live(p);
    assert.equal(await themeAction(p), 'Switch to light mode');
    assert.equal(await canvasColor(p), dark);
  }));

  test('320px: signup, prediction settlement, live feed, chat across tabs, Ask', { timeout: 60_000 }, () => scenario(async (p, ctx, { app, base }) => {
    await p.emulateMedia({ colorScheme: 'light' });
    await p.goto(base); await live(p);
    await themeToggle(p).click(); await noOverflow(p);
    await account(p, 'qa-fan@example.test', 'test-fan-password', 'QA Fan');
    await text(p, '#profile-label', 'QA Fan');
    await checkHeaderActions(p, false, [1440, 320]);
    assert.equal(await p.locator('#profile-label').evaluate(el => el.scrollWidth <= el.clientWidth), true, 'a short account name fits at 320px');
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
    await p.route("**/api/push/key", route => route.fulfill({ json: { publicKey: "test-key" } }));
    await p.route("**/api/push/subscribe", route => route.fulfill({ json: { ok: true } }));
    await p.route("**/api/push/unsubscribe", route => route.fulfill({ json: { ok: true } }));
    // Run this script as browser-side JS without the Node test transpiler rewriting it.
    await p.addInitScript(`(() => {
      let subscription = null;
      Object.defineProperty(Notification, "permission", { get: () => "granted" });
      Notification.requestPermission = async () => "granted";
      const registration = { pushManager: {
        getSubscription: async () => subscription,
        subscribe: async () => (subscription = {
          endpoint: location.origin + "/mock-push",
          toJSON() { return { endpoint: this.endpoint }; },
          async unsubscribe() { subscription = null; return true; },
        }),
      } };
      Object.defineProperty(navigator.serviceWorker, "ready", { get: () => Promise.resolve(registration) });
      Object.defineProperty(navigator.serviceWorker, "getRegistration", { value: async () => registration });
    })()`);
    await p.emulateMedia({ colorScheme: 'light' });
    await p.goto(base); await live(p);
    await themeToggle(p).click();
    await p.locator('#auth-btn').focus(); await p.keyboard.press('Enter');
    await p.locator('#auth-dialog[open]').waitFor();
    assert.equal(await p.locator('#auth-email').evaluate(el => el === document.activeElement), true);
    await p.keyboard.press('Escape');
    assert.equal(await p.locator('#auth-btn').evaluate(el => el === document.activeElement), true);
    await account(p, 'keyboard@fan.test', 'test-fan-password', 'QA Fan');
    await text(p, '#profile-label', 'QA Fan');
    await p.locator('#push-btn').waitFor();
    const alerts = p.getByRole('button', { name: 'Wicket alerts', exact: true });
    assert.equal(await alerts.getAttribute('aria-pressed'), 'false');
    await checkHeaderActions(p, true, [1440, 600, 471, 470, 390, 320]);
    const profileFits = () => p.locator('#profile-label').evaluate(el => el.scrollWidth <= el.clientWidth);
    assert.ok(await profileFits(), 'a short name fits with alerts off at 320px');
    assert.equal(await p.locator('#auth-btn').evaluate(el => el === document.activeElement), true);
    await alerts.focus();
    await p.keyboard.press('Space');
    await p.locator('#push-btn[aria-pressed=true]:enabled').waitFor().catch(async error => {
      throw new Error(`Alert enable failed: ${await p.locator('#banner').textContent()}`, { cause: error });
    });
    await checkHeaderActions(p, true, [1440, 471, 470, 320]);
    assert.ok(await profileFits(), 'a short name fits with alerts on at 320px');
    await alerts.click();
    await p.locator('#push-btn[aria-pressed=false]:enabled').waitFor();
    await p.locator('#tab-feed').focus(); await p.keyboard.press('ArrowRight');
    assert.equal(await p.locator('#tab-chat').getAttribute('aria-selected'), 'true');
    await p.keyboard.press('End');
    assert.equal(await p.locator('#tab-ask').getAttribute('aria-selected'), 'true');
    await p.keyboard.press('Home');
    assert.equal(await p.locator('#tab-feed').getAttribute('aria-selected'), 'true');
    await p.click('#auth-btn'); await noOverflow(p);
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
    await text(p, '#profile-label', 'QA Fan');
    await p.unroute('**/api/auth/logout'); await p.click('#sign-out');
    await text(p, '#auth-confirmation', 'signed out');
    assert.equal(await p.locator('#auth-btn').evaluate(el => el === document.activeElement), true);
  }, 'allow'));

  test('panel failure Retry clears the warning and restores leaderboard', { timeout: 30_000 }, () => scenario(async (p, _ctx, { base }) => {
    await p.route('**/api/matches/demo/leaderboard', route => route.fulfill({ status: 503, json: { error: 'Temporary leaderboard error' } }));
    await p.goto(base); await live(p); await text(p, '#banner', 'Temporary leaderboard error');
    await p.unroute('**/api/matches/demo/leaderboard');
    await p.locator('#banner').getByRole('button', { name: 'Retry' }).click();
    await p.locator('#banner').waitFor({ state: 'hidden' });
    await p.click('#tab-board'); await noOverflow(p);
  }));

  test('320px: live Over 1 stays distinct from predictions for Over 2', { timeout: 30_000 }, () => scenario(async (p, _ctx, { app, base }) => {
    await p.goto(base); await live(p);
    const prediction = p.getByRole('region', { name: 'Over prediction' });
    await prediction.getByRole('heading', { name: 'Predict next over' }).waitFor();
    await text(p, '#predict .pr-sub', 'Over 1 · Innings 1');
    await app.step(O.wide);
    await p.getByRole('list', { name: 'Deliveries in over 1', exact: true }).locator('[title="0.1wd"]').waitFor();
    await text(p, '#predict .pr-sub', 'Over 2 · Innings 1');
    await steps(app, Array(6).fill(O.dot));
    await p.getByRole('list', { name: 'Deliveries in over 1', exact: true }).locator('[title="0.6"]').waitFor();
    await text(p, '.feed-over', 'End of Over 1');
    await text(p, '.pr-prev', 'Over 1 went for 1');
    await app.step(O.dot);
    await p.getByRole('list', { name: 'Deliveries in over 2', exact: true }).locator('[title="1.1"]').waitFor();
    await prediction.getByText('No more overs to predict in this innings.').waitFor();
    assert.doesNotMatch(await prediction.innerText(), /Over 3/);
    await steps(app, Array(5).fill(O.dot));
    await text(p, '#predict .pr-sub', 'Over 1 · Innings 2');
    await noOverflow(p);
  }, 'block', 2));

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

  test('320px: keyboard-accessible venue guide and pinned toss follow the demo round', { timeout: 30_000 }, () => scenario(async (p, ctx, { app, base }) => {
    await p.goto(base); await live(p);
    const fixture = p.locator('#fixture');
    await fixture.getByRole('button', { name: /Match details/ }).getByText('Wankhede Stadium, Mumbai').waitFor();
    await fixture.getByRole('button', { name: /Match details/ }).focus(); await p.keyboard.press('Enter');
    const venue = fixture.getByRole('region', { name: 'Venue guide' });
    for (const detail of ['Mumbai, India', '33,108', 'India', 'Mumbai Cricket Association', 'Mumbai Indians']) {
      await venue.getByText(detail, { exact: true }).waitFor();
    }
    await venue.getByRole('link', { name: 'Source: Mumbai Indians' }).waitFor();
    const toss = p.getByRole('region', { name: 'Demo toss · Before play' });
    const call = 'Alyssa Healy (Australia) called heads. The coin landed tails.';
    await toss.getByText(call, { exact: true }).waitFor();
    await fixture.getByRole('region', { name: 'Demo toss' }).getByText(call, { exact: true }).waitFor();
    assert.equal(await p.locator('.feed-item').count(), 0);
    await fixture.getByText('Awaiting first ball', { exact: true }).waitFor();
    const first = await app.step(O.wide);
    const firstStart = new Date(first.createdAt).toISOString();
    const summaryStart = fixture.locator('.fixture-summary time');
    await fixture.locator(`.fixture-summary time[datetime="${firstStart}"]`).waitFor();
    assert.match(await summaryStart.innerText(), /IST$/);
    await steps(app, Array(6).fill(O.dot));
    const final = await app.step(O.two);
    await p.locator(`.feed-item[data-seq="${final.seq}"]`).waitFor();
    await toss.getByText('India won the toss and chose to bat.', { exact: true }).waitFor();
    assert.equal(await summaryStart.getAttribute('datetime'), firstStart);
    const next = await app.step(O.one);
    const nextStart = new Date(next.createdAt).toISOString();
    await toss.getByText('Australia won the toss and chose to bowl.', { exact: true }).waitFor();
    await fixture.locator(`.fixture-summary time[datetime="${nextStart}"]`).waitFor();
    assert.equal(await toss.count(), 1);
    await noOverflow(p);
    await p.setViewportSize({ width: 1360, height: 900 });
    await noOverflow(p);
    const fresh = await ctx.newPage();
    await fresh.goto(base); await live(fresh);
    await fresh.getByRole('region', { name: 'Demo toss · Before play' }).getByText('Australia won the toss and chose to bowl.').waitFor();
    assert.equal(await fresh.locator('#fixture .fixture-summary time').getAttribute('datetime'), nextStart);
  }));

  test('Match details sweeps open and closed without jumping the score; reduced motion stays instant', { timeout: 30_000 }, () => scenario(async (p, _ctx, { app, base }) => {
    await app.step(O.one);
    await p.goto(base); await live(p);
    const fixture = p.locator('#fixture');
    const summary = fixture.getByRole('button', { name: /Match details/ });
    const source = fixture.getByRole('link', { name: 'Source: Mumbai Indians' });
    const scoreCoords = () => p.locator('.col-main .scoreboard').evaluate(el => el.getBoundingClientRect().top + scrollY);
    const measure = () => fixture.evaluate(el => {
      // Pause the CSS transition at its midpoint to check an actual in-between layout, independent of CI frame rate.
      getComputedStyle(el.querySelector('.fixture-panel')!).gridTemplateRows;
      const transitions = el.getAnimations({ subtree: true });
      const height = transitions.find(a => a instanceof CSSTransition && a.transitionProperty === 'grid-template-rows');
      if (!height) throw new Error('Panel height transition did not run');
      const crease = transitions.find(a => a instanceof CSSTransition && a.transitionProperty === 'transform'
        && (a.effect as KeyframeEffect | null)?.target === el.querySelector('.fixture-reveal'));
      if (!crease) throw new Error('Crease line transition did not run');
      for (const a of transitions) a.pause();
      for (const a of transitions) a.currentTime = Number(a.effect!.getTiming().duration) / 2;
      const midY = document.querySelector('.col-main .scoreboard')!.getBoundingClientRect().top + scrollY;
      const divider = getComputedStyle(el.querySelector('.fixture-reveal')!, '::before');
      const scale = new DOMMatrix(divider.transform).a;
      for (const a of transitions) a.finish();
      const endY = document.querySelector('.col-main .scoreboard')!.getBoundingClientRect().top + scrollY;
      return { midY, endY, scale };
    });
    await p.emulateMedia({ reducedMotion: 'no-preference' });
    const closedY = await scoreCoords();
    await summary.focus(); await p.keyboard.press('Enter');
    const opening = await measure();
    assert.ok(closedY < opening.midY && opening.midY < opening.endY, 'score glides down on open');
    assert.ok(opening.scale > 0 && opening.scale < 1, 'green divider draws across the panel');
    await source.waitFor();
    await p.keyboard.press('Tab');
    assert.equal(await source.evaluate(el => el === document.activeElement), true, 'venue link is reachable from the open summary');
    await p.keyboard.press('Shift+Tab'); await p.keyboard.press('Space');
    const closing = await measure();
    assert.ok(closing.endY < closing.midY && closing.midY < opening.endY, 'score glides back on close');
    assert.equal(closing.endY, closedY);
    assert.equal(await source.count(), 0, 'closed venue link is not exposed');
    await noOverflow(p);
    await p.setViewportSize({ width: 1360, height: 900 });
    await p.emulateMedia({ reducedMotion: 'reduce' });
    await summary.focus(); await p.keyboard.press('Enter');
    await source.waitFor();
    assert.equal(await fixture.evaluate(el => el.getAnimations({ subtree: true }).length), 0);
    await summary.click();
    assert.equal(await source.count(), 0);
    await noOverflow(p);
  }));

  test('320px: squads and both partnerships render, and the award follows the live result', { timeout: 30_000 }, () => scenario(async (p, ctx, { app, base }) => {
    await p.goto(base); await live(p);
    const squads = p.locator('#squads');
    await squads.locator('summary').focus(); await p.keyboard.press('Enter');
    const india = squads.getByRole('region', { name: 'India squad' });
    const australia = squads.getByRole('region', { name: 'Australia squad' });
    await india.getByText('Bench', { exact: true }).waitFor();
    await australia.getByText('Support Staff', { exact: true }).waitFor();
    await india.locator('abbr[title="wicketkeeper"]').waitFor();
    assert.equal(await australia.locator('abbr[title="captain"]').count(), 1);
    await noOverflow(p);
    await p.setViewportSize({ width: 1360, height: 900 });
    await noOverflow(p);
    await p.setViewportSize({ width: 320, height: 740 });
    await squads.locator('summary').click();

    await steps(app, [O.four, O.wide, O.wicket, O.six]);
    const card = p.locator('#scorecard');
    await card.locator('summary').click();
    const pairs = card.getByRole('region', { name: 'India Partnerships' });
    await pairs.getByText('1st wicket', { exact: true }).waitFor();
    await pairs.getByText('At the crease', { exact: true }).waitFor();
    await pairs.getByText('Jemimah Rodrigues', { exact: true }).waitFor();
    assert.deepEqual(await pairs.locator('.sc-pair-head > :last-child').allTextContents(), ['5 runs (2 balls)', '6 runs (1 ball)']);
    const ribbons = pairs.locator('.sc-ribbon');
    assert.equal(await ribbons.count(), 2);
    assert.equal(await ribbons.first().getAttribute('viewBox'), '0 0 6 8');
    assert.deepEqual(await ribbons.first().locator('rect').evaluateAll(rects => rects.map(rect => [rect.getAttribute('x'), rect.getAttribute('width')])), [['0', '4'], ['4', '1']]);
    assert.equal(await ribbons.first().locator('.sc-run-2').evaluate(rect => getComputedStyle(rect).fill), 'rgb(224, 226, 223)');
    await noOverflow(p);
    await steps(app, [O.dot, O.dot, O.dot]);
    await pairs.getByText('Unbroken', { exact: true }).waitFor();
    assert.equal(await pairs.getByText('At the crease', { exact: true }).count(), 0);
    const award = p.locator('.sb-award');
    assert.equal(await award.count(), 0);
    await steps(app, [O.six, O.six]);
    const chase = card.getByRole('region', { name: 'Australia Partnerships' });
    await chase.getByText('Alyssa Healy', { exact: true }).waitFor();
    const notOut = card.getByRole('table', { name: 'Australia batting' })
      .getByRole('rowheader', { name: 'Alyssa Healy not out', exact: true });
    await notOut.waitFor();
    assert.equal(await notOut.locator('.sc-name').innerText(), 'Alyssa Healy*');
    assert.equal(await notOut.locator('.sc-status').count(), 0);
    await award.getByRole('heading', { name: 'Player of the Match' }).waitFor();
    await award.getByText('Darcie Brown', { exact: true }).waitFor();
    await award.getByText('Australia · 1 wicket', { exact: true }).waitFor();
    await noOverflow(p);
    const reloaded = await ctx.newPage();
    await reloaded.goto(base); await live(reloaded);
    await text(reloaded, '.sb-award', 'Darcie Brown');
    await app.step(O.one);
    await award.waitFor({ state: 'hidden' });
    await reloaded.locator('.sb-award').waitFor({ state: 'hidden' });
  }));

  test('320px: live wickets name the dismissed batter, catcher and bowler', { timeout: 30_000 }, () => scenario(async (p, _ctx, { app, base }) => {
    await p.goto(base); await live(p);
    const card = p.locator('#scorecard');
    await card.locator('summary').click();
    await steps(app, [O.four, O.dot]);
    const wicket = await app.step({ ...O.wicket, kind: 'wicket', dismissal: 'caught' });
    const { batter, bowler } = wicket;
    const fielder = wicket.dismissal?.fielder;
    assert.ok(fielder);
    const credit = `by ${fielder} off ${bowler}`;
    const line = p.locator(`.feed-item[data-seq="${wicket.seq}"]`);
    await line.getByText('AI', { exact: true }).waitFor();
    await line.getByText(`${batter} is out, caught ${credit}`, { exact: false }).waitFor();
    const batting = card.getByRole('table', { name: 'India batting' });
    const row = batting.locator('tr[data-status=out]').filter({ hasText: batter });
    await row.locator('.sc-status').getByText(`c ${fielder} b ${bowler}`, { exact: true }).waitFor();
    assert.equal(await row.locator('.sc-name').innerText(), batter);
    await row.getByRole('rowheader', { name: `${batter} Caught ${credit}`, exact: true }).waitFor();
    assert.deepEqual(await row.getByRole('cell').allTextContents(), ['4', '3', '1', '0', '133.33']);
    await card.locator('.sc-fow').getByText(`Caught ${credit}`, { exact: false }).waitFor();
    await noOverflow(p);
  }));

  test('live scoreboard celebrates fours, sixes and wickets without delaying official scores', { timeout: 30_000 }, () => scenario(async (p, _ctx, { app, base }) => {
    await steps(app, [O.six, O.two]);
    await p.emulateMedia({ reducedMotion: 'no-preference' });
    await p.goto(base); await live(p);
    const board = p.locator('#scoreboard');
    assert.equal(await board.getAttribute('data-moment'), null, 'existing six does not animate at boot');
    await p.evaluate(() => {
      const board = document.querySelector('#scoreboard')!;
      const observer = new MutationObserver(() => {
        const value = board.querySelector('.sb-runs .sb-value')?.textContent;
        if (!board.querySelector('.sb-fielder-chase') || !value) return;
        const official = board.querySelector('.sb-main > .sr-only')?.textContent;
        document.documentElement.setAttribute(`data-four-${value}`, official ?? '');
        if (value === '12') observer.disconnect();
      });
      observer.observe(board, { subtree: true, childList: true, characterData: true });
    });
    const originalRow = await board.locator('.sb-main').boundingBox();
    const originalScore = await board.locator('.sb-score').boundingBox();
    await app.step(O.four);
    const chase = board.locator('.sb-fielder-chase svg');
    await chase.waitFor({ state: 'attached' });
    assert.equal(await chase.evaluate(el => getComputedStyle(el).animationName), 'sb-fielder-in');
    for (const [selector, animation] of [
      ['.sb-chase-ball', 'sb-chase-roll'], ['.sb-chase-runner', 'sb-chase-run'], ['.sb-chase-rope', 'sb-chase-touch'],
    ]) {
      assert.equal(await chase.locator(selector).evaluate(el => getComputedStyle(el).animationName), animation);
    }
    await text(p, '#sb-announce', 'IND 12/0');
    await p.locator('html[data-four-12="12 for 0"]').waitFor();
    assert.equal(await p.locator('html').getAttribute('data-four-8'), '12 for 0');
    assert.ok(await p.locator('html[data-four-9],[data-four-10],[data-four-11]').count(), 'the visual score counts up');
    assert.equal((await board.locator('.sb-main').boundingBox())!.height, originalRow!.height);
    const score = (await board.locator('.sb-score').boundingBox())!;
    assert.equal(score.x + score.width, originalScore!.x + originalScore!.width);
    assert.ok((await chase.boundingBox())!.width >= 40, 'there is room for the chase at 320px');
    await noOverflow(p);

    await p.setViewportSize({ width: 1440, height: 850 });
    await p.evaluate(() => {
      const board = document.querySelector('#scoreboard')!;
      new MutationObserver(() => {
        if (!board.querySelector('.sb-big-six') || document.documentElement.hasAttribute('data-six-initial')) return;
        const count = board.querySelector('.sb-runs .sb-value')?.textContent;
        const official = board.querySelector('.sb-main > .sr-only')?.textContent;
        document.documentElement.setAttribute('data-six-initial', `${count}|${official}`);
      }).observe(board, { subtree: true, childList: true, attributes: true });
    });
    await app.step(O.six);
    const badge = board.locator('.sb-six-badge');
    await badge.waitFor({ state: 'attached' });
    assert.equal(await p.locator('html').getAttribute('data-six-initial'), '12|18 for 0');
    assert.equal(await badge.locator('text').textContent(), '6');
    for (const [selector, animation] of [
      ['.sb-six-badge', 'sb-big-six'], ['.sb-six-left', 'sb-six-panel-left'], ['.sb-six-right', 'sb-six-panel-right'],
    ]) {
      assert.equal(await board.locator(selector).evaluate(el => getComputedStyle(el).animationName), animation);
    }
    await text(p, '#sb-announce', 'IND 18/0');
    await p.locator('.sb-six-label').waitFor();
    await text(p, '.sb-runs .sb-six-impact', '18');
    assert.equal(await board.locator('.sb-six-impact').evaluate(el => getComputedStyle(el).animationName), 'sb-six-receive');
    await noOverflow(p);

    await app.step({ kind: 'wicket', bat: 0, extra: 0, dismissal: 'bowled' });
    const bail = board.locator('.sb-bail-left');
    await bail.waitFor({ state: 'attached' });
    assert.equal(await bail.evaluate(el => getComputedStyle(el).animationName), 'sb-bail-left');
    await text(p, '#sb-announce', 'IND 18/1');
    await text(p, '.sb-wkts .sb-value', '1');
    assert.equal(await p.locator('.sb-runs').innerText(), '18');

    await app.step(O.six);
    await badge.waitFor({ state: 'attached' });
    await p.emulateMedia({ reducedMotion: 'reduce' });
    await badge.waitFor({ state: 'detached' });
    assert.equal(await p.locator('.sb-runs').innerText(), '24');
    await p.emulateMedia({ reducedMotion: 'no-preference' });
    assert.equal(await board.getAttribute('data-moment'), null, 'old celebration cannot restart');
  }, 'block', 5));

  test('replay and reduced motion apply scores without celebration; an ordinary live ball ends motion', { timeout: 30_000 }, () => scenario(async (p, ctx, { app, base }) => {
    await p.goto(base); await live(p);
    await app.step(O.four);
    await text(p, '#sb-announce', 'IND 4/0');
    const board = p.locator('#scoreboard');
    assert.equal(await board.getAttribute('data-moment'), null);
    assert.equal(await p.locator('.sb-runs').innerText(), '4');
    assert.equal(await board.locator('.sb-fielder-chase').count(), 0);
    await p.emulateMedia({ reducedMotion: 'no-preference' });
    await p.evaluate(() => {
      const board = document.querySelector('#scoreboard')!;
      new MutationObserver(() => document.documentElement.setAttribute('data-celebrated', '')).observe(board, {
        attributes: true, attributeFilter: ['data-moment'],
      });
    });
    await ctx.setOffline(true);
    await p.locator('#conn[data-state="offline"]').waitFor();
    await steps(app, [O.six, O.wicket, O.four]);
    await ctx.setOffline(false); await live(p);
    await p.locator('.feed-item[data-seq="4"]').waitFor();
    assert.equal(await p.locator('html').getAttribute('data-celebrated'), null, 'replayed four, six and wicket never animate');
    assert.equal(await p.locator('.sb-score').innerText(), '14/1');

    await app.step(O.four);
    await board.locator('.sb-fielder-chase').waitFor({ state: 'attached' });
    await app.step(O.one);
    await p.locator('.feed-item[data-seq="6"]').waitFor();
    assert.equal(await board.getAttribute('data-moment'), null);
    assert.equal(await p.locator('.sb-score').innerText(), '19/1');
  }, 'block', 5));

  test('full scorecard recovers on reconnect without waiting for a new delivery', { timeout: 30_000 }, () => scenario(async (p, ctx, { app, base }) => {
    await app.step(O.four);
    await p.goto(base); await live(p);
    await ctx.setOffline(true);
    await p.locator('#conn[data-state="offline"]').waitFor();
    const card = p.locator('#scorecard');
    await card.locator('summary').click();
    await card.getByText(/scorecard is unavailable/i).waitFor();
    await ctx.setOffline(false); await live(p);
    await card.getByRole('table', { name: 'India batting' }).waitFor();
    assert.equal(await card.getByRole('button', { name: 'Retry' }).count(), 0);
  }));

  test('full scorecard rejects a snapshot older than the visible score and can retry', { timeout: 30_000 }, () => scenario(async (p, _ctx, { app, base }) => {
    await app.step(O.four);
    await p.goto(base); await live(p);
    await p.route('**/api/matches/demo/scorecard', route => route.fulfill({ json: { seq: 0, innings: [] } }), { times: 1 });
    const card = p.locator('#scorecard');
    await card.locator('summary').click();
    await card.getByRole('button', { name: 'Retry' }).click();
    await card.getByRole('table', { name: 'India batting' }).waitFor();
  }));

  test('a delayed match refresh cannot discard deliveries received while it was in flight', { timeout: 30_000 }, () => scenario(async (p, _ctx, { app, base }) => {
    // Observe a completed refresh in the browser, after React has processed its response.
    await p.addInitScript(() => {
      const fetchOriginal = window.fetch.bind(window);
      window.fetch = async (...args) => {
        const response = await fetchOriginal(...args);
        if (response.headers.has('x-qa-held-refresh')) {
          const json = response.json.bind(response);
          response.json = async () => {
            const body = await json();
            setTimeout(() => { document.documentElement.dataset.qaRefresh = 'applied'; }, 0);
            return body;
          };
        }
        return response;
      };
    });
    await p.goto(base); await live(p);
    let markHeld!: () => void;
    const held = new Promise<void>(resolve => { markHeld = resolve; });
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await p.route('**/api/matches', async route => {
      const response = await route.fetch();
      markHeld();
      await gate;
      await route.fulfill({ response, headers: { ...response.headers(), 'x-qa-held-refresh': 'yes' } });
    }, { times: 1 });
    try {
      await app.step(O.four);
      await held;
      await app.step(O.one);
      await p.locator('.feed-item[data-seq="2"]').waitFor();
    } finally { release(); }
    await p.locator('html[data-qa-refresh="applied"]').waitFor();
    assert.deepEqual(await p.locator('.feed-item').evaluateAll(rows => rows.map(row => (row as HTMLElement).dataset.seq)), ['2', '1']);
    await app.step(O.dot);
    await p.locator('.feed-item[data-seq="3"]').waitFor();
    assert.deepEqual(await p.locator('.feed-item').evaluateAll(rows => rows.map(row => (row as HTMLElement).dataset.seq)), ['3', '2', '1']);
  }));

  test('service worker reloads a saved scoreboard offline and reconnects without duplicate deliveries', { timeout: 60_000 }, () => scenario(async (p, ctx, { app, base }) => {
    await p.goto(base); await live(p);
    await app.step(O.four);
    await p.locator('.feed-item[data-seq="1"]').waitFor();
    await p.waitForFunction(() => !!navigator.serviceWorker.controller && !!localStorage.getItem('kb:snapshot:v1'));
    await p.waitForFunction(() => JSON.parse(localStorage.getItem('kb:snapshot:v1')!).lastSeq === 1);
    await p.emulateMedia({ colorScheme: 'light' });
    await themeToggle(p).click();
    const dark = await canvasColor(p);
    await ctx.setOffline(true);
    await p.reload(); await text(p, '#banner', 'Offline');
    assert.equal(await themeAction(p), 'Switch to light mode');
    assert.equal(await canvasColor(p), dark);
    await p.locator('.feed-item[data-seq="1"]').waitFor();
    await app.step(O.one); await app.step(O.wicket);
    await ctx.setOffline(false); await live(p);
    await p.locator('.feed-item[data-seq="3"]').waitFor();
    assert.deepEqual(await p.locator('.feed-item').evaluateAll(rows => rows.map(row => Number((row as HTMLElement).dataset.seq))), [3, 2, 1]);
    await p.locator('#banner').waitFor({ state: 'hidden' });
  }, 'allow'));

});
