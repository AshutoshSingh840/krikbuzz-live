import { ballToken, chaseLine, currentOver, overLabel, resolveTeam, resultText } from '../lib/format';
import type { Ball, Match } from '../lib/types';

type Props = {
  match: Match | null;
  balls: Ball[];
  status: 'loading' | 'ready' | 'error';
  announce: string;
  flash: 'wicket' | 'boundary' | null;
};

function ScoreBody({ match, status }: Pick<Props, 'match' | 'status'>) {
  if (status === 'loading') return <><div className="skeleton" aria-hidden="true"></div><p className="sr-only">Loading scoreboard</p></>;
  if (status === 'error' && !match) return <p className="empty">Scores are unavailable right now.</p>;
  if (!match) return <p className="empty">No match is on right now. The next one starts shortly.</p>;
  const score = match.score;
  if (!score) {
    return (
      <>
        <div className="sb-head"><span className="sb-kicker">{match.name}</span></div>
        <p className="sb-wait">Awaiting the first ball</p>
      </>
    );
  }
  const teams = Array.isArray(match.teams) ? match.teams : [];
  const result = resultText(match.result);
  const batting = resolveTeam(teams, score.team);
  const bowling = teams.map((t) => resolveTeam(teams, t)).find((t) => t.code !== batting.code)?.name ?? '';
  const statusLabel = result ? 'Result' : score.ended ? 'Innings break' : 'Live';
  const chase = chaseLine(score, match.maxOvers);
  const batters = score.batters ?? [];
  return (
    <>
      <div className="sb-head">
        <span className="sb-kicker">{match.name} · Innings {score.innings}</span>
        <span className="sb-status" data-status={statusLabel.toLowerCase().replace(' ', '-')}>{statusLabel}</span>
      </div>
      <div className="sb-main">
        <h2 className="sb-team"><span className="sb-code">{batting.code}</span><span className="sb-full">{batting.name}</span></h2>
        <p className="sb-score"><span className="sb-runs">{score.runs}</span><span className="sb-slash">/</span><span className="sb-wkts">{score.wickets}</span></p>
      </div>
      <dl className="sb-stats">
        <div><dt>Overs</dt><dd>{score.overs}<small>/{match.maxOvers}</small></dd></div>
        <div><dt>Run rate</dt><dd>{Number(score.runRate ?? 0).toFixed(2)}</dd></div>
        {score.target != null && <div><dt>Target</dt><dd>{score.target}</dd></div>}
      </dl>
      {chase && <p className="sb-chase">{chase}</p>}
      {batters.length > 0 && (
        <ul className="sb-batters" aria-label="Batters at the crease">
          {batters.map((b, i) => (
            <li key={b.name}>
              <span className="bt-name">
                {b.name}
                {i === 0 && <><span className="sr-only"> (on strike)</span><span aria-hidden="true" className="strike">*</span></>}
              </span>
              <span className="bt-fig"><b>{b.runs}</b> <small>({b.balls})</small></span>
            </li>
          ))}
        </ul>
      )}
      {bowling && <p className="sb-vs">vs {bowling}</p>}
      {result && <p className="sb-result">{result}</p>}
    </>
  );
}

function OverStrip({ balls }: { balls: Ball[] }) {
  const { over, balls: inOver } = currentOver(balls);
  if (over == null) return null;
  const runs = inOver.reduce((sum, b) => sum + (b.runs ?? 0), 0);
  return (
    <>
      <span className="os-label">{overLabel(over)}</span>
      <ol className="os-chips" aria-label="Deliveries this over">
        {inOver.map((b) => {
          const t = ballToken(b);
          return <li key={b.seq} className="chip" data-tone={t.tone} title={b.delivery}>{t.text}</li>;
        })}
      </ol>
      <span className="os-runs">{runs} run{runs === 1 ? '' : 's'}</span>
    </>
  );
}

export function Scoreboard({ match, balls, status, announce, flash }: Props) {
  return (
    <section id="scoreboard" className="scoreboard" aria-labelledby="sb-title" data-flash={flash ?? undefined}>
      <h1 id="sb-title" className="sr-only">Scoreboard</h1>
      <div id="sb-body" className="sb-body"><ScoreBody match={match} status={status} /></div>
      <div id="over-strip" className="over-strip" hidden={!balls.length}><OverStrip balls={balls} /></div>
      <p id="sb-announce" className="sr-only" aria-live="polite">{announce}</p>
    </section>
  );
}
