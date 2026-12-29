import { useEffect, useState } from 'react';
import type { ScoreMoment } from '../lib/live';

const timing = {
  four: { steps: 4, first: 280, interval: 55 },
  six: { steps: 6, first: 390, interval: 50 },
  wicket: { steps: 1, first: 300, interval: 1 },
};

function FielderChase() {
  return (
    <div className="sb-fielder-chase" aria-hidden="true">
      <svg viewBox="0 0 142 62" fill="none">
        <path d="M5 45h130" stroke="currentColor" strokeOpacity=".3" />
        <path className="sb-chase-rope" d="M123 11q-11 19 0 39" stroke="currentColor" strokeWidth="2.5" strokeDasharray="3 3" />
        <g className="sb-chase-runner" stroke="#d2cec6" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="35" cy="21" r="3.4" fill="#d2cec6" stroke="none" />
          <path d="m33 26-5 9m4-8 5 5 6-1m-11-4-7 3-5-2m8 7 8 3 4 7m-12-10-7 7-5 1" />
        </g>
        <circle className="sb-chase-ball" cx="118" cy="41" r="3.3" fill="#f7f3ec" />
      </svg>
    </div>
  );
}

function BigSix() {
  return (
    <div className="sb-big-six" aria-hidden="true">
      <svg viewBox="0 0 175 80" preserveAspectRatio="none">
        <path className="sb-six-left" d="M24 37H154L175 17H84Z M46 50H152L140 59H21Z" fill="currentColor" />
      </svg>
      <svg viewBox="167 0 86 80" className="sb-six-center">
        <g className="sb-six-badge">
          <path d="M180 6H253L241 74H167Z" fill="#332a18" stroke="currentColor" strokeWidth="1.3" />
          <text x="210" y="63" textAnchor="middle" fill="currentColor">6</text>
        </g>
      </svg>
      <svg viewBox="245 0 175 80" preserveAspectRatio="none">
        <path className="sb-six-right" d="M396 37H266L245 17H336Z M374 50H268L280 59H399Z" fill="currentColor" />
      </svg>
    </div>
  );
}

function FlyingBails() {
  return (
    <svg className="sb-stumps" viewBox="0 0 42 48" aria-hidden="true">
      <path d="M13 42V22M21 42V22M29 42V22M6 43H35" />
      <path className="sb-bail sb-bail-left" d="M12 21H21" />
      <path className="sb-bail sb-bail-right" d="M22 21H30" />
    </svg>
  );
}

type Figures = { runs: number; wickets: number };

function AnimatedReadout({ runs, wickets, moment }: Figures & { moment: ScoreMoment }) {
  const { steps, first, interval } = timing[moment.kind];
  const [count, setCount] = useState(0);
  useEffect(() => {
    const start = performance.now();
    const timers = Array.from({ length: steps }, (_, index) => window.setTimeout(() => {
      // If the main thread was busy, skip steps that are already over.
      setCount(Math.min(steps, Math.max(index + 1, 1 + Math.floor((performance.now() - start - first) / interval))));
    }, first + index * interval));
    return () => timers.forEach(timer => window.clearTimeout(timer));
  }, [steps, first, interval]);

  const four = moment.kind === 'four', six = moment.kind === 'six', out = moment.kind === 'wicket';
  const shown = count === steps ? moment.to : moment.from + count;
  const settled = count === steps;
  return (
    <>
      {four && <FielderChase />}
      {six && <BigSix />}
      {out && <FlyingBails />}
      <p className="sb-score" aria-hidden="true" data-landed={count > 0 || undefined}>
        <span className="sb-runs">
          {out ? runs : <><span className="sb-measure">{runs}</span><span className={six && settled ? 'sb-value sb-six-impact' : 'sb-value'}>{shown}</span></>}
        </span>
        <span className="sb-slash">/</span>
        <span className="sb-wkts">
          {out ? <><span className="sb-measure">{wickets}</span><span className={settled ? 'sb-value sb-impact' : 'sb-value'}>{shown}</span></> : wickets}
        </span>
        {out && <span className="sb-wicket-label">Wicket · +1 wicket</span>}
      </p>
      {six && count > 0 && <span className="sb-six-label" aria-hidden="true">Six · +6</span>}
    </>
  );
}

export function ScoreReadout({ runs, wickets, moment }: Figures & { moment: ScoreMoment | null }) {
  const active = moment && moment.to === (moment.kind === 'wicket' ? wickets : runs) ? moment : null;
  // Leave the official score and live announcement independent of the visual count-up.
  return (
    <>
      <p className="sr-only">{runs} for {wickets}</p>
      {active ? <AnimatedReadout key={active.seq} runs={runs} wickets={wickets} moment={active} /> : (
        <p className="sb-score" aria-hidden="true">
          <span className="sb-runs">{runs}</span><span className="sb-slash">/</span><span className="sb-wkts">{wickets}</span>
        </p>
      )}
    </>
  );
}
