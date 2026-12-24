import { useRef, useState, type FormEvent } from 'react';
import { ApiError, ROUTES, type Api } from '../lib/api';
import type { Answer, Match } from '../lib/types';
import type { Voice } from '../hooks/useVoice';
import { MicButton } from './MicButton';

const MAX = 300;
const KEEP = 20;

type Props = { active: boolean; match: Match | null; api: Api; voice: Voice; openAuth: () => void };

export function AskPanel({ active, match, api, voice, openAuth }: Props) {
  const [question, setQuestion] = useState('');
  const [error, setError] = useState('');
  const [answers, setAnswers] = useState<Answer[]>([]);
  const nextId = useRef(0);

  const ask = async (raw: string) => {
    setError('');
    const value = raw.trim();
    if (!value || !match) return;
    if (voice.isActive('ask')) voice.cancel();
    const id = ++nextId.current;
    setAnswers((list) => [...list, { id, question: value, pending: true }].slice(-KEEP));
    setQuestion('');
    const settle = (patch: Partial<Answer>) => setAnswers((list) => list.map((a) => (a.id === id ? { ...a, ...patch, pending: false } : a)));
    try {
      const { answer } = await api<{ answer?: string }>(ROUTES.ask(match.id), { method: 'POST', body: { question: value } });
      settle({ answer: answer || 'No answer available for that yet.' });
    } catch (err) {
      settle({ error: err instanceof Error ? err.message : 'Could not get an answer.' });
      if (err instanceof ApiError && err.status === 401) openAuth();
    }
  };
  const askRef = useRef(ask);
  askRef.current = ask;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void ask(question);
  };

  return (
    <section id="panel-ask" role="tabpanel" aria-labelledby="tab-ask" className="panel" data-active={String(active)}>
      <h2 className="panel-title">Ask the scorer</h2>
      <form id="ask-form" className="composer" onSubmit={submit}>
        <label htmlFor="ask-input" className="sr-only">Question about this match</label>
        <input
          id="ask-input" name="question" maxLength={MAX} autoComplete="off" placeholder="Who has the most runs?" value={question}
          onChange={(e) => { if (voice.isActive('ask')) voice.cancel(); setQuestion(e.target.value); }}
        />
        <MicButton
          voice={voice} target="ask" inputId="ask-input" label="Ask by voice"
          options={() => ({ draft: question, maxLength: MAX, onText: setQuestion, onError: setError, onFinal: (value) => void askRef.current(value) })}
        />
        <button className="btn btn-primary" type="submit">Ask</button>
      </form>
      <p id="ask-error" className="form-error" role="alert">{error}</p>
      <div id="ask-body" aria-live="polite">
        {answers.length ? (
          <ol className="qa">
            {[...answers].reverse().map((q) => (
              <li key={q.id}>
                <p className="q">{q.question}</p>
                <p className={q.error ? 'a err' : 'a'}>{q.pending ? <span className="muted">Checking the scorecard…</span> : q.answer ?? q.error}</p>
              </li>
            ))}
          </ol>
        ) : (
          <p className="empty">Ask for the top scorer, current score, or chase target.</p>
        )}
      </div>
    </section>
  );
}
