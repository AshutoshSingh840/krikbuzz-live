export const DEFAULT_MAX_OVERS = 20;

export const teams = [
  { code: 'IND', name: 'India', captain: 'Harmanpreet Kaur', keeper: 'Richa Ghosh', players: ['Smriti Mandhana','Shafali Verma','Jemimah Rodrigues','Harmanpreet Kaur','Richa Ghosh','Deepti Sharma','Yastika Bhatia','Radha Yadav','Renuka Singh','Pooja Vastrakar','Shreyanka Patil'] },
  { code: 'AUS', name: 'Australia', captain: 'Alyssa Healy', keeper: 'Alyssa Healy', players: ['Alyssa Healy','Beth Mooney','Ellyse Perry','Tahlia McGrath','Ashleigh Gardner','Grace Harris','Annabel Sutherland','Georgia Wareham','Sophie Molineux','Megan Schutt','Darcie Brown'] }
];
export const buckets = ['0–5','6–10','11+'];
export const bucketFor = (runs: number) => runs < 6 ? 0 : runs < 11 ? 1 : 2;
export const pointsFor = (guess: number, actual: number) => Math.abs(guess - actual) === 0 ? 10 : Math.abs(guess - actual) === 1 ? 3 : 0;
export const overs = (legal: number) => `${Math.floor(legal / 6)}.${legal % 6}`;
export const rate = (runs: number, legal: number) => legal ? Number((runs * 6 / legal).toFixed(2)) : 0;
export type DismissalKind = 'caught' | 'bowled' | 'lbw' | 'stumped';
export type Dismissal = { kind: 'caught' | 'stumped'; fielder: string } | { kind: 'bowled' | 'lbw'; fielder?: never };
export type Outcome = { bat: number; extra: 0 | 1 } & (
  | { kind: 'runs' | 'wide' | 'no-ball' }
  | { kind: 'wicket'; dismissal?: DismissalKind }
);

export function wicketText(batter: string, bowler: string, dismissal?: Dismissal) {
  switch (dismissal?.kind) {
    case 'caught': return `${batter} is out, caught by ${dismissal.fielder} off ${bowler}.`;
    case 'stumped': return `${batter} is out, stumped by ${dismissal.fielder} off ${bowler}.`;
    case 'bowled': return `${batter} is out, bowled by ${bowler}.`;
    case 'lbw': return `${batter} is out LBW to ${bowler}.`;
    default: return `${batter} is out. Wicket to ${bowler}.`;
  }
}
const outcomes: Outcome[] = [
  {bat:0,extra:0,kind:'runs'}, {bat:1,extra:0,kind:'runs'}, {bat:1,extra:0,kind:'runs'},
  {bat:2,extra:0,kind:'runs'}, {bat:4,extra:0,kind:'runs'}, {bat:6,extra:0,kind:'runs'},
  {bat:0,extra:1,kind:'wide'}, {bat:0,extra:1,kind:'no-ball'}, {bat:0,extra:0,kind:'wicket'}
];
const dismissalKinds: readonly DismissalKind[] = ['caught', 'caught', 'caught', 'bowled', 'bowled', 'lbw', 'stumped'];
export const roll = (): Outcome => {
  const outcome = outcomes[[0,0,0,1,1,1,2,2,2,3,3,4,4,4,5,5,6,7,8,8][Math.floor(Math.random()*20)]];
  return outcome.kind === 'wicket' ? { ...outcome, dismissal: dismissalKinds[Math.floor(Math.random() * dismissalKinds.length)] } : outcome;
};
export type State = { innings:number; runs:number; wickets:number; legal:number; striker:number; partner:number; next:number; overRuns:number; overStarted:boolean; ended:boolean; freeHit:boolean };
export const initial = (innings = 1): State => ({ innings, runs:0, wickets:0, legal:0, striker:0, partner:1, next:2, overRuns:0, overStarted:false, ended:false, freeHit:false });
export function deliver(previous: State, outcome: Outcome, target: number | null, maxOvers: number) {
  if (previous.ended) throw new Error('Innings ended');
  const shot = previous.freeHit && outcome.kind === 'wicket' ? outcomes[0] : outcome;
  const legal = shot.extra === 0;
  const over = Math.floor(previous.legal / 6);
  const state: State = { ...previous, legal:previous.legal+Number(legal), runs:previous.runs+shot.bat+shot.extra,
    wickets:previous.wickets+Number(shot.kind==='wicket'), overRuns:previous.overRuns+shot.bat+shot.extra,
    overStarted:true, freeHit:shot.kind==='no-ball'||(!legal&&previous.freeHit) };
  const endOver = legal && state.legal % 6 === 0;
  state.ended = state.wickets===10 || state.legal===maxOvers*6 || (target !== null && state.runs>=target);
  if (shot.kind==='wicket' && !state.ended) state.striker=state.next++;
  if ((shot.bat%2===1) !== endOver) [state.striker,state.partner]=[state.partner,state.striker];
  const settled = endOver || state.ended ? state.overRuns : null;
  if (settled !== null) { state.overRuns=0; state.overStarted=false; }
  return { state, shot, legal, over, settled, delivery:`${over}.${previous.legal%6+1}${legal?'':shot.kind==='wide'?'wd':'nb'}` };
}
export const teamFor = (innings: number) => teams[(innings-1)%2];
