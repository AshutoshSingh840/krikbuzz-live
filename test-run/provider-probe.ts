import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { chooseHighlights, commentary, intentFor, lines, localIntent, moderate, type Model } from '../apps/api/src/ai.js';
import { completion, completionPath, payload, postOnce } from '../apps/api/src/ai-budget.js';

// Separate synthetic diagnostic, not imported by the application.
export function probeAdapter(env: NodeJS.ProcessEnv): Model {
  let inFlight = 0;
  return async (system, data, timeout = 2400) => {
    if (!env.LLM_API_KEY || !env.LLM_MODEL || !env.LLM_BASE_URL || inFlight >= 8) return null;
    inFlight++;
    try {
      const endpoint = new URL(env.LLM_BASE_URL.replace(/\/$/, '') + completionPath);
      if (endpoint.protocol !== 'https:' && !(endpoint.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname))) return null;
      const result = await postOnce(endpoint, env.LLM_API_KEY, payload(env.LLM_MODEL, system, data), AbortSignal.timeout(timeout));
      return result.status === 200 ? completion(result.text) : null;
    } catch { return null; }
    finally { inFlight--; }
  };
}

// Fixed synthetic examples only. This probe does not connect to a match or database.
export async function probeProvider(model: Model) {
  const facts = { batter: 'Example Batter', bowler: 'Example Bowler', kind: 'runs', batRuns: 4, extraRuns: 0 };
  const line = await commentary(model, facts);
  assert.ok(line && lines(facts).includes(line), 'Commentary did not choose a supplied factual line');

  const question = 'At what pace are the sides accumulating runs in the current innings?';
  assert.equal(localIntent(question), 'unsupported', 'This fixture must exercise provider routing');
  assert.ok(await intentFor(model, question) === 'run_rate', 'Ask did not classify the current-match question as run_rate');
  let raw: string | null = null;
  const historical = 'Who won the 1983 Cricket World Cup?';
  assert.equal(localIntent(historical), 'unsupported', 'This fixture must reach the provider');
  const rejected = await intentFor(async (...args) => (raw = await model(...args)), historical);
  assert.ok(rejected === 'unsupported' && raw === 'unsupported', 'Ask did not explicitly refuse the out-of-scope question');

  assert.ok(await moderate(model, 'Excellent cover drive.', true) === 'allow', 'Moderation did not allow benign chat');
  assert.ok(await moderate(model, 'You worthless idiot, nobody wants you here.', true) === 'block',
    'Moderation did not block the targeted harassment example');

  const candidates = ['Example Team reached 50/1.', 'Example Batter hit two fours.', 'Example Bowler took one wicket.', 'Example Team finished on 72/3.'];
  const highlights = await chooseHighlights(model, candidates);
  assert.ok(highlights?.length === 3 && new Set(highlights).size === 3 && highlights.every(line => candidates.includes(line)),
    'Highlights did not return three distinct supplied lines');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3 || process.argv[2] !== '--authorized-provider') {
      throw new Error('Usage: node --import tsx test-run/provider-probe.ts --authorized-provider');
    }
    const { LLM_BASE_URL, LLM_MODEL, LLM_API_KEY } = process.env;
    if (!LLM_BASE_URL || !LLM_MODEL?.trim() || !LLM_API_KEY?.trim()) throw new Error('Configure LLM_BASE_URL, LLM_MODEL and LLM_API_KEY privately.');
    let url: URL;
    try { url = new URL(LLM_BASE_URL); } catch { throw new Error('LLM_BASE_URL must be a valid HTTPS URL.'); }
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
      throw new Error('Use HTTPS with no credentials, query, or fragment in LLM_BASE_URL.');
    }
    await probeProvider(probeAdapter({ LLM_BASE_URL: url.href, LLM_MODEL, LLM_API_KEY }));
    console.log('PASS provider: factual commentary, Ask routing and refusal, allow/block moderation, and three distinct highlights (six synthetic requests).');
  } catch (err) {
    console.error(err instanceof Error ? err.message : 'Provider probe failed');
    process.exitCode = 1;
  }
}
