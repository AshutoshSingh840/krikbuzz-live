export type Team = { code: string; name: string };
export type TeamRef = Team | string | null | undefined;

export type Batter = { name: string; runs: number; balls: number };

export type Score = {
  innings: number;
  team: TeamRef;
  runs: number;
  wickets: number;
  legal: number;
  overs: string;
  runRate: number;
  batters?: Batter[];
  target: number | null;
  ended: boolean;
};

export type PredictionWindow = { innings: number; over: number; open: boolean };

export type Summary = {
  innings: number;
  highlights: Array<string | { text?: string; summary?: string }> | string;
  source?: 'ai' | 'rules' | string;
};

export type Match = {
  id: string;
  name: string;
  teams: TeamRef[];
  maxOvers: number;
  seq?: number;
  score: Score | null;
  prediction: PredictionWindow | null;
  previous?: Score | null;
  result: string | null | { summary?: string; text?: string; description?: string; winner?: TeamRef };
  highlights?: Summary[];
};

export type BallKind = 'runs' | 'wide' | 'no-ball' | 'wicket';

export type Ball = {
  type?: 'ball';
  seq: number;
  matchId: string;
  innings: number;
  over: number;
  delivery: string;
  batter: string;
  bowler: string;
  kind: BallKind;
  runs: number;
  batRuns: number;
  extraRuns?: number;
  legal: boolean;
  score?: Score;
  prediction?: PredictionWindow;
  overRuns: number | null;
  createdAt?: number;
  result?: string | null;
  commentary?: string;
  commentarySource?: 'ai' | 'rules' | string;
};

export type ChatMessage = { id: number; name: string; text: string; createdAt: number | string };

export type LeaderRow = { userId: string; name: string; points: number; predictions: number };

export type User = { id: string; name: string; role: 'fan' | 'admin' };
export type Auth = { token: string; user: User };

export type Answer = { id: number; question: string; pending: boolean; answer?: string; error?: string };

export type LiveMessage =
  | (Ball & { type: 'ball' })
  | { type: 'commentary'; seq: number; commentary: string; commentarySource?: string }
  | { type: 'chat'; message: ChatMessage }
  | { type: 'leaderboard' }
  | ({ type: 'summary' } & Summary)
  | { type: 'ready'; seq: number };

export type ScorecardBatter = { name: string; runs: number; balls: number; fours: number; sixes: number; status: 'out' | 'not-out' };
export type ScorecardBowler = { name: string; overs: string; maidens: number; runs: number; wickets: number; economy: number | null };
export type FallOfWicket = { wicket: number; runs: number; batter: string; delivery: string };

export type InningsCard = {
  innings: number;
  team: string;
  runs: number;
  wickets: number;
  overs: string;
  ended: boolean;
  batting: ScorecardBatter[];
  bowling: ScorecardBowler[];
  extras: { total: number; wides: number; noBalls: number };
  fallOfWickets: FallOfWicket[];
  yetToBat: string[];
  partnership: { runs: number; balls: number } | null;
};

export type ScorecardResponse = { seq: number; innings: InningsCard[] };
