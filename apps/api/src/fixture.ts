import { teamFor } from './cricket.js';

// Real ground information; the fixture, start time and toss are part of the demo.
export const demoVenue = {
  stadium: 'Wankhede Stadium', city: 'Mumbai', country: 'India',
  capacity: 33108, hostTeam: 'India', association: 'Mumbai Cricket Association',
  homeTeam: 'Mumbai Indians', ends: ['Garware Pavilion End', 'Tata End'],
  timeZone: 'Asia/Kolkata', source: 'https://www.mumbaiindians.com/stadium',
};

export function demoRound(innings: number, startedAt: number | null) {
  const openingInnings = innings % 2 === 1 ? innings : innings - 1;
  const batting = teamFor(openingInnings);
  const fielding = teamFor(openingInnings + 1);
  // The visiting captain calls heads. Alternate the demo outcome, preserving the
  // simulator's fixed opening order even when the visitor wins and chooses to bowl.
  const visitorWins = openingInnings % 4 === 3;
  return {
    openingInnings, startedAt,
    toss: {
      caller: fielding.captain, callerTeam: fielding.code, call: 'heads' as const,
      landed: visitorWins ? 'heads' as const : 'tails' as const,
      winner: visitorWins ? fielding.code : batting.code,
      decision: visitorWins ? 'bowl' as const : 'bat' as const,
    },
  };
}
