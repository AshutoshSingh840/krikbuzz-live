import type { LeaderRow, User } from '../lib/types';

type Props = { active: boolean; rows: LeaderRow[]; me: User | null; loading: boolean };

export function LeaderboardPanel({ active, rows, me, loading }: Props) {
  let body;
  if (rows.length) {
    body = (
      <table className="lb">
        <thead><tr><th scope="col">#</th><th scope="col">Fan</th><th scope="col" className="num">Calls</th><th scope="col" className="num">Pts</th></tr></thead>
        <tbody>
          {rows.map((r, i) => {
            const mine = !!me && r.userId === me.id;
            return (
              <tr key={r.userId} className={mine ? 'me' : undefined} aria-current={mine ? 'true' : undefined}>
                <td className="rank">{i + 1}</td><td>{r.name}</td><td className="num">{r.predictions}</td><td className="num pts">{r.points}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    );
  } else if (loading) body = <p className="empty">Loading leaderboard…</p>;
  else body = <p className="empty">No settled predictions yet. Points land after each over.</p>;
  return (
    <section id="panel-board" role="tabpanel" aria-labelledby="tab-board" className="panel" data-active={String(active)}>
      <h2 className="panel-title">Prediction leaders</h2>
      <div id="board-body">{body}</div>
    </section>
  );
}
