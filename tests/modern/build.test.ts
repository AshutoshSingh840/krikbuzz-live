import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const sw = fileURLToPath(new URL('../../apps/web/dist/sw.js', import.meta.url));

test('built service worker has no unresolved build tokens and a concrete precache list', {
  skip: !existsSync(sw) && !process.env.CI ? 'Run npm run build:web first' : false,
}, () => {
  assert.ok(existsSync(sw), 'CI must build apps/web before testing');
  const source = readFileSync(sw, 'utf8');
  assert.doesNotMatch(source, /__KB_[A-Z_]+__/, 'every __KB_*__ placeholder is substituted, including repeats and comments');
  const shell = source.match(/const SHELL = (\[[^\]]*\]);/)?.[1];
  assert.ok(shell, 'SHELL is assigned a literal array');
  const files = JSON.parse(shell) as string[];
  assert.ok(files.includes('/') || files.includes('/index.html'), 'precache includes the app shell');
  assert.ok(files.some(f => /^\/assets\/.+\.js$/.test(f)), 'precache includes the hashed bundle');
  assert.ok(files.includes('/theme.js'), 'precache includes the first-paint theme script');
  assert.ok(files.includes('/theme-ink.svg'), 'precache includes the same-origin ink mask');
  assert.match(source, /const CACHE = `krikbuzz-shell-\$\{"[^"]+"\}`|const CACHE = `krikbuzz-shell-[^`$]+`/);
});
