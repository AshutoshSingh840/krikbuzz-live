import type { Api } from '../lib/api';
import { ballToken, chaseLine, currentOver, overLabel, resolveTeam, resultText } from '../lib/format';
import type { ScoreMoment } from '../lib/live';
import type { Ball, Match, Score } from '../lib/types';
import { ScoreReadout } from './ScoreReadout';
import { Scorecard } from './Scorecard';
import { Squads } from './Squads';

type Props = {
  match: Match | null;
  balls: Ball[];
  status: 'loading' | 'ready' | 'error';
  announce: string;
  moment: ScoreMoment | null;
  connection: 'connecting' | 'live' | 'offline';
  api: Api;
};

type OtherSide = { code: string; name: string; figure: string; overs: string | null };

function otherSide(match: Match, score: Score, allBalls: Ball[]): OtherSide | null {
  const batting = resolveTeam(match.teams, score.team);
  const other = (Array.isArray(match.teams) ? match.teams : []).map((t) => resolveTeam(match.teams, t)).find((t) => t.code !== batting.code);
  if (!other) return null;
  if (score.innings % 2 === 1) return { ...other, figure: 'Yet to bat', overs: null };
  // Only the opening innings of this round counts; an older snapshot can carry a previous round.
  const opening = score.innings - 1;
  const prior = (match.previous?.innings === opening ? match.previous : null) ?? allBalls.findLast((b) => b.innings === opening)?.score ?? null;
  if (prior) return { ...other, figure: `${prior.runs}/${prior.wickets}`, overs: prior.overs };
  return score.target != null ? { ...other, figure: String(score.target - 1), overs: null } : null;
}

function ScoreBody({ match, status, balls, allBalls, connection, moment }: Pick<Props, 'match' | 'status' | 'balls' | 'connection' | 'moment'> & { allBalls: Ball[] }) {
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
  const result = resultText(match.result);
  const award = match.playerOfMatch;
  const figures = award && [
    award.runs > 0 && `${award.runs} run${award.runs === 1 ? '' : 's'}`,
    award.wickets > 0 && `${award.wickets} wicket${award.wickets === 1 ? '' : 's'}`,
  ].filter(Boolean).join(' · ');
  const batting = resolveTeam(match.teams, score.team);
  const live = !score.ended && !result;
  const statusLabel = result ? 'Result' : score.ended ? 'Innings break' : connection === 'offline' ? 'Offline' : connection === 'connecting' ? 'Connecting' : 'Live';
  const chase = chaseLine(score, match.maxOvers);
  const batters = score.batters ?? [];
  const lastBowler = balls.at(-1)?.bowler;
  const side = otherSide(match, score, allBalls);
  return (
    <>
      <div className="sb-head">
        <span className="sb-kicker">{match.name} · Innings {score.innings % 2 === 1 ? 1 : 2}</span>
        <span className="sb-status" data-status={statusLabel.toLowerCase().replace(' ', '-')}>{statusLabel}</span>
      </div>
      <div className="sb-main">
        <h2 className="sb-team"><span className="sb-code">{batting.code}</span><span className="sb-full">{batting.name}</span></h2>
        <ScoreReadout runs={score.runs} wickets={score.wickets} moment={moment} />
      </div>
      {side && (
        <p className="sb-other">
          <span className="tl-team"><b>{side.code}</b> <span className="tl-name">{side.name}</span></span>
          <span className="tl-fig" data-pending={side.figure === 'Yet to bat' || undefined}>
            <b>{side.figure}</b>{side.overs && <small> ({side.overs} ov)</small>}
          </span>
        </p>
      )}
      <dl className="sb-stats">
        <div><dt>Overs</dt><dd>{score.overs}<small>/{match.maxOvers}</small></dd></div>
        <div><dt>Run rate</dt><dd>{Number(score.runRate ?? 0).toFixed(2)}</dd></div>
        {score.target != null && <div><dt>Target</dt><dd>{score.target}</dd></div>}
      </dl>
      {chase && <p className="sb-chase">{chase}</p>}
      {live && (batters.length > 0 || lastBowler) && (
        <div className="sb-crease">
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
          {lastBowler && <p className="sb-bowler"><span>Last bowler</span> <b>{lastBowler}</b></p>}
        </div>
      )}
      {result && <p className="sb-result">{result}</p>}
      {result && score.ended && award && (
        <div className="sb-award">
          <h2>Player of the Match</h2>
          <p><strong>{award.name}</strong> <span>{resolveTeam(match.teams, award.team).name} · {figures}</span></p>
        </div>
      )}
    </>
  );
}

function OverStrip({ balls }: { balls: Ball[] }) {
  const { over, completed, balls: inOver } = currentOver(balls);
  if (over == null) return null;
  const last = inOver.at(-1);
  const note = completed || (last?.legal && last.delivery.endsWith('.6')) ? 'Complete' : last?.score?.ended ? 'Innings ended' : '';
  const runs = last?.overRuns ?? inOver.reduce((sum, b) => sum + (b.runs ?? 0), 0);
  return (
    <>
      <span className="os-label">{overLabel(over)}{note && <small>{note}</small>}</span>
      <ol className="os-chips" aria-label={`Deliveries in ${overLabel(over).toLowerCase()}`}>
        {inOver.map((b) => {
          const t = ballToken(b);
          return <li key={b.seq} className="chip" data-tone={t.tone} title={b.delivery}>{t.text}</li>;
        })}
      </ol>
      <span className="os-runs">{runs} run{runs === 1 ? '' : 's'}</span>
    </>
  );
}

export function Scoreboard({ match, balls, status, announce, moment, connection, api }: Props) {
  const innings = match?.score?.innings;
  const shown = innings == null ? [] : balls.filter((b) => b.innings === innings);
  const latestSeq = Math.max(match?.seq ?? 0, balls.at(-1)?.seq ?? 0);
  const active = moment && moment.seq === latestSeq && moment.innings === innings ? moment : null;
  return (
    <section id="scoreboard" className="scoreboard" aria-labelledby="sb-title" data-moment={active?.kind}>
      <h1 id="sb-title" className="sr-only">Scoreboard</h1>
      <div id="sb-body" className="sb-body"><ScoreBody match={match} status={status} balls={shown} allBalls={balls} connection={connection} moment={active} /></div>
      <div id="over-strip" className="over-strip" hidden={!shown.length}><OverStrip balls={shown} /></div>
      {match && status !== 'loading' && (
        <>
          <Scorecard key={match.id} matchId={match.id} latestSeq={latestSeq} connection={connection} teams={Array.isArray(match.teams) ? match.teams : []} api={api} />
          <Squads key={`${match.id}-squads`} teams={match.teams} />
        </>
      )}
      <p id="sb-announce" className="sr-only" aria-live="polite">{announce}</p>
    </section>
  );
}
