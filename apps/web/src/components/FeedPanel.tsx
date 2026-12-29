import { ballToken, dismissalLabel, overLabel, tossLines } from '../lib/format';
import { endsOver } from '../lib/live';
import type { Ball, Match, Summary } from '../lib/types';

const AiTag = () => <span className="tag" title="Written by the AI commentator">AI</span>;

function highlightText(h: string | { text?: string; summary?: string }) {
  return typeof h === 'string' ? h : h?.text ?? h?.summary ?? '';
}

function Highlights({ summaries }: { summaries: Summary[] }) {
  return [...summaries].reverse().map((s) => {
    const items = (Array.isArray(s.highlights) ? s.highlights : [s.highlights]).filter(Boolean);
    return (
      <article className="hl" key={s.innings}>
        <h3>Innings {s.innings} highlights {s.source === 'ai' && <AiTag />}</h3>
        <ul>{items.map((h, i) => <li key={i}>{highlightText(h)}</li>)}</ul>
      </article>
    );
  });
}

function FeedItem({ ball }: { ball: Ball }) {
  const t = ballToken(ball);
  const overEnd = endsOver(ball) && ball.delivery;
  return (
    <>
      {overEnd && (
        <li className="feed-over">
          End of {overLabel(ball.over)} · {ball.overRuns ?? ''} run{ball.overRuns === 1 ? '' : 's'} · {ball.score?.runs ?? ''}/{ball.score?.wickets ?? ''}
        </li>
      )}
      <li className="feed-item" data-seq={ball.seq} data-tone={t.tone}>
        <span className="feed-del">{ball.delivery}</span>
        <span className="chip" data-tone={t.tone} aria-label={ball.kind === 'wicket' ? 'Wicket' : `${ball.runs} run${ball.runs === 1 ? '' : 's'}`}>{t.text}</span>
        <p className="feed-text">
          {ball.commentary ?? (ball.kind === 'wicket'
             ? `Wicket! ${ball.batter}. ${dismissalLabel({ ...ball.dismissal, bowler: ball.bowler })}.`
             : <>{ball.bowler} to {ball.batter}, <span className="muted">commentary on its way…</span></>)}
          {ball.commentarySource === 'ai' && ball.commentary && <AiTag />}
        </p>
      </li>
    </>
  );
}

type Props = { active: boolean; match: Match | null; balls: Ball[]; summaries: Summary[]; loading: boolean; unavailable: boolean };

export function FeedPanel({ active, match, balls, summaries, loading, unavailable }: Props) {
  const round = match?.roundInfo;
  const toss = match && round && tossLines(match.teams, round.toss);
  let body;
  if (balls.length || summaries.length) {
    body = (
      <>
        <Highlights summaries={summaries} />
        <ol className="feed" reversed>{[...balls].reverse().map((b) => <FeedItem key={b.seq} ball={b} />)}</ol>
      </>
    );
  } else if (unavailable) body = <p className="empty">Commentary will appear once the connection is back.</p>;
  else if (loading) body = <p className="empty">Loading commentary…</p>;
  else body = <p className="empty">No deliveries yet. Ball-by-ball commentary appears here.</p>;
  return (
    <section id="panel-feed" role="tabpanel" aria-labelledby="tab-feed" className="panel" data-active={String(active)}>
      <h2 className="panel-title">Ball by ball</h2>
      <div id="feed-body">
        {toss && (
          <section className="feed-toss" aria-labelledby="feed-toss-title">
            <span className="feed-toss-coin" aria-hidden="true" />
            <div>
              <h3 id="feed-toss-title">Demo toss · Before play</h3>
              <p><strong>{toss.result}</strong></p>
              <p>{toss.call}</p>
            </div>
          </section>
        )}
        {body}
      </div>
    </section>
  );
}
