import { Fragment } from 'react';
import { fixtureFacts, fixtureStatus, teamCode, teamLabel } from '../lib/format';
import type { Match } from '../lib/types';

type Props = {
  match: Match | null;
  matches: Match[];
  connection: string;
  placeholder: string;
  onChoose: (id: string) => void;
};

export function Fixture({ match, matches, connection, placeholder, onChoose }: Props) {
  const [tone, label] = fixtureStatus(match, connection);
  const teams = match?.teams?.filter(teamLabel) ?? [];
  const canSwitch = matches.length >= 2;
  return (
    <>
      <div id="fixture-placeholder" className="fixture-placeholder" role="status" hidden={!!match}>{placeholder}</div>
      <details id="fixture" className="fixture" hidden={!match}>
        <summary className="fixture-summary">
          <span className="fixture-copy">
            <span className="fixture-meta">
              <span className="fixture-kicker">Match centre</span>
              <span id="fixture-status" className="fixture-status" data-tone={tone}>{label}</span>
            </span>
            <span id="fixture-teams" className="fixture-teams">
              {teams.length === 2
                ? teams.map((team, i) => {
                  const code = String(teamCode(team));
                  return (
                    <Fragment key={code + i}>
                      {i > 0 && <span className="fixture-versus">vs</span>}
                      <span className="fixture-team">
                        <span className="fixture-crest" data-team={code.toLowerCase()} aria-hidden="true">{code.slice(0, 4)}</span>
                        <span>{teamLabel(team)}</span>
                      </span>
                    </Fragment>
                  );
                })
                : match?.name || 'Current match'}
            </span>
          </span>
          <span className="fixture-toggle" aria-hidden="true"></span>
          <span className="sr-only">Match details</span>
        </summary>
        <div className="fixture-details">
          <dl id="fixture-facts" className="fixture-facts">
            {match && fixtureFacts(match).map(([term, value]) => (
              <div key={term}><dt>{term}</dt><dd>{value}</dd></div>
            ))}
          </dl>
          <div id="fixture-picker" className="fixture-picker" hidden={!canSwitch}>
            <label htmlFor="match-select">Switch match</label>
            <select id="match-select" disabled={!canSwitch} value={match ? String(match.id) : ''} onChange={(e) => onChoose(e.target.value)}>
              {matches.map((m) => (
                <option key={m.id} value={String(m.id)}>{m.name} · {fixtureStatus(m, 'live')[1]}</option>
              ))}
            </select>
          </div>
        </div>
      </details>
    </>
  );
}
