import { useEffect, useRef, useState } from 'react';
import { ROUTES, type Api } from '../lib/api';
import { dismissalLabel, resolveTeam, scorecardDismissal } from '../lib/format';
import type { InningsCard, Partnership, ScorecardResponse, TeamRef } from '../lib/types';

type Props = {
  matchId: string;
  latestSeq: number;
  connection: 'connecting' | 'live' | 'offline';
  teams: TeamRef[];
  api: Api;
};

const ORDINALS = ['1st', '2nd'];
const strikeRate = (runs: number, balls: number) => (balls ? ((runs * 100) / balls).toFixed(2) : '–');

const ballCount = (balls: number) => `${balls} ball${balls === 1 ? '' : 's'}`;
const runUnit = (runs: number) => runs === 1 ? 'run' : 'runs';
const wicketOrder = (wicket: number) => ORDINALS[wicket - 1] ?? (wicket === 3 ? '3rd' : `${wicket}th`);

function RunRibbon({ runs, scale }: { runs: number[]; scale: number }) {
  let offset = 0;
  return (
    <svg className="sc-ribbon" viewBox={`0 0 ${scale} 8`} preserveAspectRatio="none" aria-hidden="true" focusable="false">
      {runs.map((width, i) => {
        const x = offset;
        offset += width;
        return width > 0 && <rect key={i} className={`sc-run-${i}`} x={x} width={width} height={8} />;
      })}
    </svg>
  );
}

function Partnerships({ pairs, team, innings, wickets }: { pairs: Partnership[]; team: string; innings: number; wickets: number }) {
  const longest = Math.max(0, ...pairs.map(pair => pair.runs));
  return (
    <section className="sc-pairs" aria-labelledby={`sc-pairs-${innings}`}>
      <div className="sc-pairs-title">
        <h4 id={`sc-pairs-${innings}`}><span className="sr-only">{team} </span>Partnerships</h4>
        <span>Longest stand: {longest} {runUnit(longest)}</span>
      </div>
      <ol>
        {pairs.map(pair => (
          <li key={pair.wicket}>
            <div className="sc-pair-head">
              <span>
                <b>{wicketOrder(pair.wicket)} wicket</b>
                {pair.active ? <small className="sc-pair-active">At the crease</small>
                  : pair.wicket > wickets && <small className="sc-pair-active">Unbroken</small>}
              </span>
              <span><strong>{pair.runs}</strong> <small>{runUnit(pair.runs)} ({ballCount(pair.balls)})</small></span>
            </div>
            <RunRibbon runs={[pair.batters[0]?.runs ?? 0, pair.batters[1]?.runs ?? 0, pair.extras]} scale={Math.max(1, longest)} />
            <ul>
              {pair.batters.map((batter, i) => (
                <li key={batter.name}>
                  <span className="sc-pair-label"><span className={`sc-key sc-run-${i}`} aria-hidden="true" />{batter.name}</span>
                  <span>{batter.runs} <small>{runUnit(batter.runs)} ({ballCount(batter.balls)})</small></span>
                </li>
              ))}
            </ul>
            <p className="sc-pair-extras"><span className="sc-pair-label"><span className="sc-key sc-run-2" aria-hidden="true" />Extras</span><span>{pair.extras}</span></p>
          </li>
        ))}
      </ol>
    </section>
  );
}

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
                  <span className="sc-name">{b.name}{b.status === 'not-out' && <span className="sc-not-out" aria-hidden="true">*</span>}</span>
                  {b.status === 'out' ? (
                    <>
                      <span className="sc-status" aria-hidden="true">{scorecardDismissal(b.dismissal)}</span>
                      <span className="sr-only">{dismissalLabel(b.dismissal)}</span>
                    </>
                  ) : <span className="sr-only">not out</span>}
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
        {!card.partnerships && card.partnership && !card.ended && (
          <div><dt>Current partnership</dt><dd>{card.partnership.runs} <small>({card.partnership.balls} ball{card.partnership.balls === 1 ? '' : 's'})</small></dd></div>
        )}
        {card.fallOfWickets.length > 0 && (
          <div>
            <dt>Fall of wickets</dt>
            <dd>
              <ol className="sc-fow">
                {card.fallOfWickets.map((f) => (
                  <li key={f.wicket}><b>{f.wicket}-{f.runs}</b> <small>({f.batter}, {f.delivery}){f.dismissal && <> · {dismissalLabel(f.dismissal)}</>}</small></li>
                ))}
              </ol>
            </dd>
          </div>
        )}
        {card.yetToBat.length > 0 && (
          <div><dt>{card.ended ? 'Did not bat' : 'Yet to bat'}</dt><dd>{card.yetToBat.join(', ')}</dd></div>
        )}
      </dl>
      {!!card.partnerships?.length && <Partnerships pairs={card.partnerships} team={team.name} innings={card.innings} wickets={card.wickets} />}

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

export function Scorecard({ matchId, latestSeq, connection, teams, api }: Props) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<ScorecardResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [chosen, setChosen] = useState<number | null>(null);
  // Seq range the shown card already covers: from the requested cursor up to the response seq.
  const covered = useRef<{ from: number; to: number; attempt: number } | null>(null);

  useEffect(() => {
    if (!open) return;
    if (connection === 'offline') { setLoading(false); return; }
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
        if (!Number.isSafeInteger(res.seq) || res.seq < requested || !Array.isArray(res.innings)) {
          throw new Error('Invalid or outdated scorecard response.');
        }
        covered.current = { from: requested, to: res.seq, attempt };
        setData(res);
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
  }, [open, latestSeq, connection, attempt, matchId, api]);

  const offline = connection === 'offline';
  const cards = data?.innings ?? [];
  const selected = cards.find((c) => c.innings === chosen) ?? cards.at(-1);

  return (
    <details id="scorecard" className="scorecard" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary><h2 className="sc-title">Full scorecard</h2></summary>
      {open && (
        <div className="sc-body" aria-busy={loading}>
          {offline && (
            <p className="sc-note" role="status">
              {data ? 'Offline. Showing the last scorecard update.' : 'The scorecard is unavailable offline.'}
            </p>
          )}
          {!offline && error && (
            <p className="sc-note" role="status">
              {data ? 'Couldn’t update the scorecard. Showing the last update.' : 'The scorecard is unavailable right now.'}{' '}
              <button type="button" className="sc-retry" onClick={() => setAttempt((n) => n + 1)}>Retry</button>
            </p>
          )}
          {!data && !error && !offline && <p className="sc-note" role="status">Loading scorecard…</p>}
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
