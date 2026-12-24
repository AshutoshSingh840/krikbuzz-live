import { useEffect, useRef, useState } from 'react';
import { ROUTES, type Api } from '../lib/api';
import { resolveTeam } from '../lib/format';
import type { InningsCard, ScorecardResponse, TeamRef } from '../lib/types';

type Props = { matchId: string; latestSeq: number; teams: TeamRef[]; api: Api };

const ORDINALS = ['1st', '2nd'];
const strikeRate = (runs: number, balls: number) => (balls ? ((runs * 100) / balls).toFixed(1) : '–');

function Innings({ card, teams }: { card: InningsCard; teams: TeamRef[] }) {
  const team = resolveTeam(teams, card.team);
  const bowlingTeam = teams.map((t) => resolveTeam(teams, t)).find((t) => t.code !== team.code)?.name ?? 'Bowling';
  const extras = card.extras;
  return (
    <section className="sc-innings" aria-labelledby={`sc-inn-${card.innings}`}>
      <h3 id={`sc-inn-${card.innings}`} className="sc-inn-head">
        <span>{team.name}</span>
        <span className="sc-total">{card.runs}/{card.wickets} <small>({card.overs} ov)</small></span>
      </h3>

      <div className="sc-scroll">
        <table className="sc-table">
          <caption className="sr-only">{team.name} batting</caption>
          <thead>
            <tr>
              <th scope="col">Batter</th>
              <th scope="col"><abbr title="Runs">R</abbr></th>
              <th scope="col"><abbr title="Balls">B</abbr></th>
              <th scope="col"><abbr title="Fours">4s</abbr></th>
              <th scope="col"><abbr title="Sixes">6s</abbr></th>
              <th scope="col"><abbr title="Strike rate">SR</abbr></th>
            </tr>
          </thead>
          <tbody>
            {card.batting.map((b) => (
              <tr key={b.name} data-status={b.status}>
                <th scope="row">
                  <span className="sc-name">{b.name}</span>
                  <span className="sc-status">{b.status === 'out' ? 'out' : 'not out'}</span>
                </th>
                <td><b>{b.runs}</b></td>
                <td>{b.balls}</td>
                <td>{b.fours}</td>
                <td>{b.sixes}</td>
                <td>{strikeRate(b.runs, b.balls)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <dl className="sc-facts">
        <div><dt>Extras</dt><dd>{extras.total} <small>(wd {extras.wides}, nb {extras.noBalls})</small></dd></div>
        <div><dt>Total</dt><dd>{card.runs}/{card.wickets} <small>({card.overs} ov)</small></dd></div>
        {card.partnership && !card.ended && (
          <div><dt>Current partnership</dt><dd>{card.partnership.runs} <small>({card.partnership.balls} ball{card.partnership.balls === 1 ? '' : 's'})</small></dd></div>
        )}
        {card.fallOfWickets.length > 0 && (
          <div>
            <dt>Fall of wickets</dt>
            <dd>
              <ol className="sc-fow">
                {card.fallOfWickets.map((f) => (
                  <li key={f.wicket}><b>{f.wicket}-{f.runs}</b> <small>({f.batter}, {f.delivery})</small></li>
                ))}
              </ol>
            </dd>
          </div>
        )}
        {card.yetToBat.length > 0 && (
          <div><dt>{card.ended ? 'Did not bat' : 'Yet to bat'}</dt><dd>{card.yetToBat.join(', ')}</dd></div>
        )}
      </dl>

      <div className="sc-scroll">
        <table className="sc-table">
          <caption className="sr-only">{bowlingTeam} bowling</caption>
          <thead>
            <tr>
              <th scope="col">Bowler</th>
              <th scope="col"><abbr title="Overs">O</abbr></th>
              <th scope="col"><abbr title="Maidens">M</abbr></th>
              <th scope="col"><abbr title="Runs">R</abbr></th>
              <th scope="col"><abbr title="Wickets">W</abbr></th>
              <th scope="col"><abbr title="Economy">Econ</abbr></th>
            </tr>
          </thead>
          <tbody>
            {card.bowling.length === 0 && <tr><td colSpan={6} className="sc-none">No overs bowled yet</td></tr>}
            {card.bowling.map((b) => (
              <tr key={b.name}>
                <th scope="row"><span className="sc-name">{b.name}</span></th>
                <td>{b.overs}</td>
                <td>{b.maidens}</td>
                <td>{b.runs}</td>
                <td><b>{b.wickets}</b></td>
                <td>{b.economy == null ? '–' : b.economy.toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function Scorecard({ matchId, latestSeq, teams, api }: Props) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<ScorecardResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [chosen, setChosen] = useState<number | null>(null);
  // Seq range the shown card already covers: from the requested cursor up to the response seq.
  const covered = useRef<{ from: number; to: number; attempt: number } | null>(null);
  const shownSeq = useRef<number | null>(null);

  useEffect(() => {
    if (!open) return;
    const c = covered.current;
    if (c && c.attempt === attempt && latestSeq >= c.from && latestSeq <= c.to) {
      setLoading(false);
      return;
    }
    const requested = latestSeq;
    const controller = new AbortController();
    setLoading(true);
    api<ScorecardResponse>(ROUTES.scorecard(matchId), { signal: controller.signal })
      .then((res) => {
        if (controller.signal.aborted) return;
        const seq = Number(res.seq) || 0;
        const prior = shownSeq.current;
        // Drop a response older than the card on screen, unless the live cursor itself went back (match reset).
        if (prior != null && seq < prior && requested >= prior) return;
        covered.current = { from: Math.min(requested, seq), to: Math.max(requested, seq), attempt };
        shownSeq.current = seq;
        setData({ seq, innings: Array.isArray(res.innings) ? res.innings : [] });
        setError(null);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'Could not load the scorecard.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [open, latestSeq, attempt, matchId, api]);

  const cards = data?.innings ?? [];
  const selected = cards.find((c) => c.innings === chosen) ?? cards.at(-1);

  return (
    <details id="scorecard" className="scorecard" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary><h2 className="sc-title">Full scorecard</h2></summary>
      {open && (
        <div className="sc-body" aria-busy={loading}>
          {error && (
            <p className="sc-note" role="status">
              {data ? 'Couldn’t update the scorecard. Showing the last update.' : 'The scorecard is unavailable right now.'}{' '}
              <button type="button" className="sc-retry" onClick={() => setAttempt((n) => n + 1)}>Retry</button>
            </p>
          )}
          {!data && !error && <p className="sc-note" role="status">Loading scorecard…</p>}
          {data && cards.length === 0 && <p className="sc-note">The scorecard appears after the first ball.</p>}
          {cards.length > 1 && (
            <div className="seg sc-pick" role="group" aria-label="Innings">
              {cards.map((c, i) => (
                <button key={c.innings} type="button" aria-pressed={c === selected} onClick={() => setChosen(c.innings)}>
                  <b>{resolveTeam(teams, c.team).code}</b> <span>{ORDINALS[i] ?? `${i + 1}th`} innings</span>
                </button>
              ))}
            </div>
          )}
          {selected && <Innings card={selected} teams={teams} />}
        </div>
      )}
    </details>
  );
}
