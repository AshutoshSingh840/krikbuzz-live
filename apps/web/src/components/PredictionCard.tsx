import { useLayoutEffect, useRef, type FormEvent } from 'react';
import { BUCKETS, bucketForRuns, overLabel } from '../lib/format';
import type { PredictionWindow } from '../lib/types';

type Props = {
  prediction: PredictionWindow | null | undefined;
  previous: { over: number; runs: number } | null;
  myPick: string | null;
  draft: string | null;
  signedIn: boolean;
  pending: boolean;
  note: string | null;
  onDraft: (bucket: string) => void;
  onLock: (bucket: string | null) => void;
};

function Previous({ previous }: { previous: Props['previous'] }) {
  if (!previous || previous.over == null) return null;
  return (
    <p className="pr-prev">
      {overLabel(previous.over)} went for <b>{previous.runs}</b>
      {previous.runs != null && <> · {bucketForRuns(previous.runs)} bucket</>}
    </p>
  );
}

export function PredictionCard({ prediction, previous, myPick, draft, signedIn, pending, note, onDraft, onLock }: Props) {
  const section = useRef<HTMLElement>(null);
  const keepFocus = useRef(false);

  // Locking disables the focused control; keep keyboard focus on the card instead of dropping it to <body>.
  useLayoutEffect(() => {
    const card = section.current;
    if (!card) return;
    const active = document.activeElement;
    const lost = !active || active === document.body;
    if ((active && active !== card && card.contains(active) && active.matches(':disabled')) || (keepFocus.current && lost)) card.focus({ preventScroll: true });
    if (!pending) keepFocus.current = false;
  });

  if (!prediction) {
    return (
      <section ref={section} id="predict" className="card predict" aria-label="Over prediction" aria-live="polite" tabIndex={-1}>
        <h2 className="card-title">Call the over</h2>
        <p className="empty">Predictions open before each over.</p>
        <Previous previous={previous} />
      </section>
    );
  }

  const label = overLabel(prediction.over);
  const open = Boolean(prediction.open);
  const locked = myPick != null;
  const selected = myPick ?? draft;

  let status;
  if (note) status = note;
  else if (locked) status = <>Your call: <b>{myPick}</b>. {open ? 'Locked in.' : 'Settles at the end of the over.'}</>;
  else if (!open) status = 'Locked. The first ball of this over has been bowled.';
  else if (!signedIn) status = 'Sign in to make a call. Exact bucket 10 pts, adjacent 3.';
  else status = 'Exact bucket 10 pts · adjacent 3. Closes on the first ball.';

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    keepFocus.current = !!section.current?.contains(document.activeElement);
    onLock(new FormData(event.currentTarget).get('bucket')?.toString() ?? selected);
  };

  return (
    <section ref={section} id="predict" className="card predict" aria-label="Over prediction" aria-live="polite" tabIndex={-1}>
      <div className="card-head">
        <h2 className="card-title">Call {label}</h2>
        <span className="pill" data-open={String(open)}>{open ? 'Open' : 'Closed'}</span>
      </div>
      <p className="pr-sub">Innings {prediction.innings} · how many runs off the over?</p>
      <form className="pr-form" onSubmit={submit}>
        <fieldset disabled={!open || locked}>
          <legend className="sr-only">Runs in {label}</legend>
          <div className="buckets">
            {BUCKETS.map((b) => (
              <label className="bucket" key={b}>
                <input type="radio" name="bucket" value={b} checked={selected === b} disabled={!open || locked || pending} onChange={() => onDraft(b)} />
                <span><b>{b}</b><small>runs</small></span>
              </label>
            ))}
          </div>
        </fieldset>
        <button type="submit" className="btn btn-primary" disabled={!open || locked || pending}>
          {pending ? 'Locking…' : signedIn ? 'Lock prediction' : 'Sign in to predict'}
        </button>
      </form>
      <p className="pr-note" role="status">{status}</p>
      <Previous previous={previous} />
    </section>
  );
}
