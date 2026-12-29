import { Fragment, useState } from 'react';
import { fixtureFacts, fixtureStart, fixtureStatus, teamCode, teamLabel, tossLines } from '../lib/format';
import type { Match } from '../lib/types';

type Props = {
  match: Match | null;
  matches: Match[];
  connection: string;
  placeholder: string;
  onChoose: (id: string) => void;
};

export function Fixture({ match, matches, connection, placeholder, onChoose }: Props) {
  const [open, setOpen] = useState(false);
  const [tone, label] = fixtureStatus(match, connection);
  const teams = match?.teams?.filter(teamLabel) ?? [];
  const canSwitch = matches.length >= 2;
  const venue = match?.venue;
  const startedAt = match?.roundInfo?.startedAt;
  const start = startedAt == null ? null : fixtureStart(startedAt, venue?.timeZone ?? 'UTC');
  const toss = match?.roundInfo && tossLines(match.teams, match.roundInfo.toss);
  return (
    <>
      <div id="fixture-placeholder" className="fixture-placeholder" role="status" hidden={!!match}>{placeholder}</div>
      <div id="fixture" className="fixture" data-open={open} hidden={!match}>
        <button type="button" className="fixture-summary" aria-expanded={open} aria-controls="fixture-details" onClick={() => setOpen(value => !value)}>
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
            {(venue || start) && (
              <span className="fixture-at-a-glance">
                {venue && <span>{venue.stadium}, {venue.city}</span>}
                {start && <time dateTime={start.iso}>{start.date} · {start.time}</time>}
              </span>
            )}
          </span>
          <span className="fixture-control"><span className="fixture-control-label">Match details</span><span className="fixture-toggle" aria-hidden="true"></span></span>
        </button>
        <div id="fixture-details" className="fixture-panel" inert={!open} aria-hidden={!open}>
          <div className="fixture-reveal">
            <div className="fixture-details">
              <dl id="fixture-facts" className="fixture-facts">
                {match && fixtureFacts(match).map(([term, value]) => (
                  <div key={term}><dt>{term}</dt><dd>{value}</dd></div>
                ))}
                {match?.roundInfo && (
                  <div><dt>Demo match start</dt><dd>{start ? <time dateTime={start.iso}>{start.date} · {start.time}</time> : 'Awaiting first ball'}</dd></div>
                )}
              </dl>
              {toss && (
                <section className="fixture-section" aria-labelledby="fixture-toss-title">
                  <h2 id="fixture-toss-title">Demo toss</h2>
                  <p className="fixture-toss-result">{toss.result}</p>
                  <p className="fixture-toss-call">{toss.call}</p>
                </section>
              )}
              {venue && (
                <section className="fixture-section" aria-labelledby="venue-guide-title">
                  <h2 id="venue-guide-title">Venue guide</h2>
                  <p className="fixture-ground">{venue.stadium}</p>
                  <dl className="fixture-facts">
                    <div><dt>Location</dt><dd>{venue.city}, {venue.country}</dd></div>
                    <div><dt>Capacity</dt><dd>{venue.capacity.toLocaleString('en-IN')}</dd></div>
                    <div><dt>Demo match host</dt><dd>{venue.hostTeam}</dd></div>
                    <div><dt>Stadium owner</dt><dd>{venue.association}</dd></div>
                    <div><dt>Home ground of</dt><dd>{venue.homeTeam}</dd></div>
                    <div><dt>Bowling ends</dt><dd>{venue.ends.join(' · ')}</dd></div>
                  </dl>
                  <a className="fixture-source" href={venue.source}>Source: Mumbai Indians</a>
                </section>
              )}
              <div id="fixture-picker" className="fixture-picker" hidden={!canSwitch}>
                <label htmlFor="match-select">Switch match</label>
                <select id="match-select" disabled={!canSwitch} value={match ? String(match.id) : ''} onChange={(e) => onChoose(e.target.value)}>
                  {matches.map((m) => (
                    <option key={m.id} value={String(m.id)}>{m.name} · {fixtureStatus(m, 'live')[1]}</option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
