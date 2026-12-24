import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const cwd = fileURLToPath(new URL('..', import.meta.url));
function git(...args: string[]) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
}
const patterns = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /\b(?:ghp_|github_pat_)[A-Za-z0-9_]{20,}/,
  /\bAKIA[A-Z0-9]{16}\b/,
  /\bsk-[A-Za-z0-9_-]{20,}/,
  /(?:LLM_API_KEY|VAPID_PRIVATE_KEY|ADMIN_PASSWORD)[ \t]*=[ \t]*["']?[^\s"'#]{8,}/,
];
const failures: string[] = [];
function inspect(name: string, contents: string, label = name) {
  if (/(^|\/)(\.env(?:\.[^/]+)?|[^/]+\.(?:sqlite\w*|db|pem|key))$/.test(name) && !name.endsWith('.env.example')) failures.push(`${label}: disallowed release file`);
  if (patterns.some(p => p.test(contents))) failures.push(`${label}: possible secret (value redacted)`);
}
const files = (await git('ls-files', '--cached', '--others', '--exclude-standard', '-z')).split('\0').filter(Boolean);
for (const file of files) {
  if (existsSync(`${cwd}/${file}`)) inspect(file, readFileSync(`${cwd}/${file}`, 'utf8'));
}
const commits = (await git('rev-list', '--all')).trim().split('\n').filter(Boolean);
for (const commit of commits) {
  const files = (await git('ls-tree', '-r', '--name-only', '-z', commit)).split('\0').filter(Boolean);
  for (const file of files) {
    inspect(file, await git('show', `${commit}:${file}`), `${commit.slice(0, 8)}:${file}`);
  }
}
for (const failure of [...new Set(failures)]) console.error(failure);
assert.equal(failures.length, 0, 'Review possible secrets before publication');
console.log(`PASS release disclosure scan: ${files.length} working files and ${commits.length} commits. Pattern-based, not an exhaustive secret audit.`);
