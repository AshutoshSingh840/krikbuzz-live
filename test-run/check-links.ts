import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
const files = ['README.md', 'ARCHITECTURE.md'];
for (const folder of ['docs', 'test-run']) {
  for (const name of readdirSync(resolve(root, folder))) if (name.endsWith('.md')) files.push(`${folder}/${name}`);
}
const missing: string[] = [];
for (const file of files) {
  for (const match of readFileSync(resolve(root, file), 'utf8').matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)) {
    const link = match[1];
    if (/^(?:[a-z]+:|#|\/)/i.test(link)) continue;
    const target = resolve(root, dirname(file), decodeURIComponent(link.split('#')[0]));
    if (!existsSync(target) || !statSync(target).isFile()) missing.push(`${file}: ${link}`);
  }
}
assert.deepEqual(missing, [], 'Broken documentation links');
console.log(`PASS local Markdown links: ${files.length} documents`);
