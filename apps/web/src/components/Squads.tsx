import { Fragment } from 'react';
import type { Team, TeamRef } from '../lib/types';

const hasRoster = (team: TeamRef): team is Team & { players: string[] } =>
  !!team && typeof team === 'object' && !!team.players?.length;

function PlayerRole({ short, label }: { short: string; label: string }) {
  return <>{' '}<abbr title={label} aria-hidden="true">({short})</abbr><span className="sr-only"> ({label})</span></>;
}

export function Squads({ teams }: { teams: TeamRef[] }) {
  const rosters = Array.isArray(teams) ? teams.filter(hasRoster) : [];
  if (!rosters.length) return null;
  return (
    <details id="squads" className="scorecard">
      <summary><h2 className="sc-title">Team squads</h2></summary>
      <div className="sc-body">
        {rosters.map(team => (
          <section className="squad-team" key={team.code} aria-labelledby={`squad-${team.code}`}>
            <h3 id={`squad-${team.code}`}>{team.name} squad</h3>
            <dl>
              <div>
                <dt>Players</dt>
                <dd>{team.players.map((player, i) => (
                  <Fragment key={player}>
                    {i > 0 && ', '}{player}
                    {team.captain === player && <PlayerRole short="c" label="captain" />}
                    {team.keeper === player && <PlayerRole short="wk" label="wicketkeeper" />}
                  </Fragment>
                ))}</dd>
              </div>
              <div><dt>Bench</dt><dd>{team.bench?.join(', ') || 'Not listed for this demo'}</dd></div>
              <div><dt>Support Staff</dt><dd>{team.supportStaff?.join(', ') || 'Not listed for this demo'}</dd></div>
            </dl>
          </section>
        ))}
      </div>
    </details>
  );
}
