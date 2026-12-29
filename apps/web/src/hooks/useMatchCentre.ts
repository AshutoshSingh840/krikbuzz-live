import { useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, ROUTES, liveSocketUrl, type Api } from '../lib/api';
import { BUCKETS, resolveTeam, timeLabel } from '../lib/format';
import {
  CATCHUP_LIMIT, CHAT_LIMIT, SNAPSHOT_SIZE, announcement, applyLatestBall, endsOver, liveMatch,
  mergeBalls, mergeChat, mergeSummaries, openingInningsFor, pickKey, scoreMoment, type ScoreMoment,
} from '../lib/live';
import { KEYS, read, write } from '../lib/storage';
import type { Auth, Ball, ChatMessage, LeaderRow, LiveMessage, Match, Summary } from '../lib/types';

export type Tab = 'feed' | 'chat' | 'board' | 'ask';
export type ConnState = 'connecting' | 'live' | 'offline';
export type Banner = {
  kind: 'panel' | 'offline' | 'notice';
  tone: 'warn' | 'offline';
  text: string;
  action?: { label: string; run: () => void };
};

export type MatchState = {
  status: 'loading' | 'ready' | 'error';
  placeholder: string;
  matches: Match[];
  match: Match | null;
  follow: boolean;
  balls: Ball[];
  lastSeq: number;
  summaries: Summary[];
  chat: ChatMessage[];
  leaderboard: LeaderRow[];
  panelsLoading: boolean;
  picks: Record<string, string>;
  draft: string | null;
  pendingPick: boolean;
  pickNote: string | null;
  offline: boolean;
  activeTab: Tab;
  unread: boolean;
  conn: { state: ConnState; label: string };
  banner: Banner | null;
  announce: string;
  moment: ScoreMoment | null;
};

type Snapshot = { match: Match; balls?: Ball[]; lastSeq?: number; summaries?: Summary[]; savedAt?: string };

const MAX_PICKS = 100;

function initialState(): MatchState {
  return {
    status: 'loading', placeholder: 'Loading fixture…',
    matches: [], match: null, follow: read(KEYS.match, null) == null,
    balls: [], lastSeq: 0, summaries: [], chat: [], leaderboard: [], panelsLoading: true,
    picks: read<Record<string, string>>(KEYS.picks, {}), draft: null, pendingPick: false, pickNote: null,
    offline: false, activeTab: 'feed', unread: false,
    conn: { state: 'connecting', label: 'Connecting' }, banner: null, announce: '', moment: null,
  };
}

const offlineText = (savedAt?: string) =>
  `Offline — showing the ${savedAt ? `scorecard saved at ${timeLabel(savedAt)}` : 'latest scorecard'}. Live updates resume when you reconnect.`;

const sameId = (a: unknown, b: unknown) => String(a) === String(b);

type Options = { api: Api; getAuth: () => Auth | null; openAuth: () => void; cancelVoice: () => void };

export function useMatchCentre(options: Options) {
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const stateRef = useRef<MatchState | null>(null);
  stateRef.current ??= initialState();
  const [state, setState] = useState<MatchState>(stateRef.current);

  const actions = useMemo(() => {
    const get = () => stateRef.current!;
    const update = (fn: (s: MatchState) => MatchState) => {
      stateRef.current = fn(get());
      setState(stateRef.current);
    };
    const api: Api = (path, init) => optionsRef.current.api(path, init);
    const userId = () => optionsRef.current.getAuth()?.user.id;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let alive = false;
    let ws: WebSocket | null = null;
    let retry = 0;
    let selectionVersion = 0;
    const timers = { retry: 0, refresh: 0, board: 0, snapshot: 0, moment: 0 };
    const clear = (name: keyof typeof timers) => window.clearTimeout(timers[name]);

    const setConn = (conn: ConnState, label: string) => update((s) => ({
      ...s, conn: { state: conn, label }, moment: conn === 'live' ? s.moment : null,
    }));
    const setBanner = (banner: Banner | null) => update((s) => ({ ...s, banner }));

    function saveSnapshot() {
      clear('snapshot');
      timers.snapshot = window.setTimeout(() => {
        const s = get();
        if (!s.match) return;
        write(KEYS.snapshot, {
          match: s.match, balls: s.balls.slice(-SNAPSHOT_SIZE), lastSeq: s.lastSeq,
          summaries: s.summaries, savedAt: new Date().toISOString(),
        } satisfies Snapshot);
      }, 400);
    }

    function restoreSnapshot() {
      const snap = read<Snapshot | null>(KEYS.snapshot, null);
      if (!snap?.match) return null;
      update((s) => ({
        ...s, status: 'ready', match: snap.match, matches: [snap.match], balls: snap.balls ?? [],
        lastSeq: snap.lastSeq ?? 0, summaries: snap.summaries ?? [], panelsLoading: false,
      }));
      return snap;
    }

    async function loadMatches(allowReset = false) {
      const requestedAt = get().lastSeq;
      const { matches = [] } = await api<{ matches?: Match[] }>(ROUTES.matches);
      const latest = matches.find((m) => m.id === 'demo')?.seq ?? 0;
      const current = get().lastSeq;
      // Only check for a reset at startup or reconnect. While live, an older
      // snapshot may simply have been overtaken by the WebSocket.
      const reset = allowReset && current === requestedAt && latest < current;
      if (!reset && latest < current) return false;
      update((s) => ({ ...s, matches, ...(reset ? { balls: [], lastSeq: 0, summaries: [], moment: null } : {}) }));
      return true;
    }

    async function selectMatch(id: string | undefined, fresh = true) {
      const version = ++selectionVersion;
      const current = get();
      const match = current.matches.find((m) => sameId(m.id, id)) ?? liveMatch(current.matches);
      if (!match) {
        update((s) => ({ ...s, status: 'ready', match: null, placeholder: 'No matches available', panelsLoading: false }));
        return;
      }
      const changed = !sameId(current.match?.id, match.id);
      if (changed) optionsRef.current.cancelVoice();
      update((s) => ({
        ...s, status: 'ready', match: { ...match }, moment: null,
        summaries: Array.isArray(match.highlights) ? match.highlights : [],
        ...(changed ? { balls: [], lastSeq: 0, draft: null, pickNote: null, chat: [], leaderboard: [], unread: false, panelsLoading: true } : {}),
      }));
      if (!fresh) return;
      const [balls, chat, board] = await Promise.allSettled([
        api<{ balls?: Ball[]; lastSeq?: number }>(ROUTES.balls(match.id)),
        api<{ messages?: ChatMessage[] }>(ROUTES.chat(match.id)),
        api<{ leaderboard?: LeaderRow[] }>(ROUTES.leaderboard(match.id)),
      ]);
      if (version !== selectionVersion) return;
      const failed = [balls, chat, board].find((r): r is PromiseRejectedResult => r.status === 'rejected');
      update((s) => {
        const next: MatchState = { ...s, panelsLoading: false };
        if (balls.status === 'fulfilled') {
          const merged = mergeBalls(changed ? [] : s.balls, s.lastSeq, balls.value.balls);
          next.balls = merged.balls;
          next.lastSeq = Math.max(merged.lastSeq, balls.value.lastSeq ?? 0);
          next.match = applyLatestBall(s.match, merged.balls);
        }
        if (chat.status === 'fulfilled') next.chat = chat.value.messages ?? [];
        if (board.status === 'fulfilled') next.leaderboard = board.value.leaderboard ?? [];
        if (failed) {
          const message = failed.reason instanceof Error ? failed.reason.message : 'Could not load the match.';
          next.banner = { kind: 'panel', tone: 'warn', text: message, action: { label: 'Retry', run: () => void selectMatch(match.id) } };
        } else if (s.banner?.kind === 'panel') next.banner = null;
        return next;
      });
      saveSnapshot();
    }

    function mergeServerMatch(target: Match) {
      update((s) => s.match && sameId(s.match.id, target.id) ? {
        ...s,
        match: {
          ...s.match, previous: target.previous, highlights: target.highlights, name: target.name, teams: target.teams,
          venue: target.venue,
          // The HTTP snapshot may be ahead of the feed. Only use metadata for the round on screen.
          roundInfo: (target.seq ?? 0) >= s.lastSeq && target.roundInfo && s.match.score &&
            target.roundInfo.openingInnings === openingInningsFor(s.match.score.innings)
            ? target.roundInfo : s.match.roundInfo,
          result: (target.seq ?? 0) >= s.lastSeq ? target.result : s.match.result,
          playerOfMatch: (target.seq ?? 0) >= s.lastSeq ? target.playerOfMatch : s.match.playerOfMatch,
        },
        summaries: Array.isArray(target.highlights) ? mergeSummaries(s.summaries, target.highlights) : s.summaries,
      } : s);
      saveSnapshot();
    }

    function refreshMatchesSoon() {
      clear('refresh');
      timers.refresh = window.setTimeout(async () => {
        try {
          if (!await loadMatches()) return;
          const s = get();
          const target = s.follow ? liveMatch(s.matches) : s.matches.find((m) => sameId(m.id, s.match?.id));
          if (!target || !s.match) return;
          if (!sameId(target.id, s.match.id)) { await selectMatch(target.id); return; }
          mergeServerMatch(target);
        } catch { /* the next live event triggers another refresh */ }
      }, 300);
    }

    async function catchUp() {
      const id = get().match?.id;
      if (!id) return;
      for (let i = 0; i < 20; i++) {
        const { balls = [], lastSeq } = await api<{ balls?: Ball[]; lastSeq?: number }>(ROUTES.balls(id, get().lastSeq, CATCHUP_LIMIT));
        update((s) => {
          const merged = mergeBalls(s.balls, s.lastSeq, balls);
          return { ...s, balls: merged.balls, lastSeq: Math.max(merged.lastSeq, lastSeq ?? 0) };
        });
        if (balls.length < CATCHUP_LIMIT) break;
      }
      update((s) => ({ ...s, match: applyLatestBall(s.match, s.balls) }));
      saveSnapshot();
    }

    function onBall(ball: Ball, live: boolean) {
      const s = get();
      if (!s.match || ball.matchId !== s.match.id || ball.seq <= s.lastSeq) return;
      // A gap means this socket missed a delivery; reconnecting replays from the cursor.
      if (ball.seq !== s.lastSeq + 1) { ws?.close(); return; }
      const uid = userId();
      const before = s.match.prediction && pickKey(uid, s.match.prediction);
      const merged = mergeBalls(s.balls, s.lastSeq, [ball]);
      const match = applyLatestBall(s.match, merged.balls)!;
      const windowMoved = !!match.prediction && pickKey(uid, match.prediction) !== before;
      const spoken = announcement(ball, resolveTeam(match.teams, ball.score?.team).code);
      // The socket sends its replay before ready. Commit every score immediately; only
      // new live deliveries in a visible tab can add a transient presentation cue.
      const moment = live && s.conn.state === 'live' && !document.hidden && !reducedMotion.matches
        ? scoreMoment(s.match, ball) : null;
      clear('moment');
      if (moment) timers.moment = window.setTimeout(() => update((x) => ({ ...x, moment: null })), 1100);
      update((x) => ({
        ...x, ...merged, match,
        ...(windowMoved ? { draft: null, pickNote: null } : {}),
        ...(spoken ? { announce: spoken } : {}),
        moment,
      }));
      if (endsOver(ball) || ball.result || ball.score?.ended || (ball.score?.legal ?? Infinity) <= 1) refreshMatchesSoon();
      saveSnapshot();
    }

    function onCommentary(msg: { seq: number; commentary: string; commentarySource?: string }) {
      if (!get().balls.some((b) => b.seq === msg.seq)) return;
      update((s) => ({
        ...s,
        balls: s.balls.map((b) => (b.seq === msg.seq ? { ...b, commentary: msg.commentary, commentarySource: msg.commentarySource } : b)),
      }));
      saveSnapshot();
    }

    function addChat(message: ChatMessage | undefined) {
      if (!message || get().chat.some((m) => m.id === message.id)) return;
      update((s) => ({ ...s, chat: [...s.chat, message].slice(-CHAT_LIMIT), unread: s.unread || s.activeTab !== 'chat' }));
    }

    function refreshLeaderboard() {
      clear('board');
      timers.board = window.setTimeout(async () => {
        const id = get().match?.id;
        if (!id) return;
        try {
          const { leaderboard = [] } = await api<{ leaderboard?: LeaderRow[] }>(ROUTES.leaderboard(id));
          if (sameId(get().match?.id, id)) update((s) => ({ ...s, leaderboard }));
        } catch { /* keep the last board */ }
      }, 250);
    }

    function onReady() {
      retry = 0;
      setConn('live', 'Live');
      if (get().offline) {
        update((s) => ({ ...s, offline: false, banner: null }));
        refreshMatchesSoon();
      } else if (get().match && !get().match?.roundInfo) refreshMatchesSoon();
      refreshLeaderboard();
      const id = get().match?.id;
      if (!id) return;
      api<{ messages?: ChatMessage[] }>(ROUTES.chat(id))
        .then(({ messages = [] }) => { if (sameId(get().match?.id, id)) update((s) => ({ ...s, chat: mergeChat(s.chat, messages) })); })
        .catch(() => {});
    }

    function connect() {
      clear('retry');
      if (!alive || (ws && ws.readyState <= WebSocket.OPEN)) return;
      setConn('connecting', retry ? 'Reconnecting' : 'Connecting');
      if (!navigator.onLine || !get().match) {
        if (!navigator.onLine) setConn('offline', 'Offline');
        return;
      }
      const socket = new WebSocket(liveSocketUrl(get().lastSeq));
      ws = socket;
      let ready = false;
      socket.addEventListener('message', (event) => {
        if (ws !== socket) return;
        let msg: LiveMessage;
        try { msg = JSON.parse(String(event.data)); } catch { return; }
        switch (msg.type) {
          case 'ball': onBall(msg, ready); break;
          case 'commentary': onCommentary(msg); break;
          case 'chat': addChat(msg.message); break;
          case 'leaderboard': refreshLeaderboard(); break;
          case 'summary':
            if (get().match) {
              update((s) => ({ ...s, summaries: mergeSummaries(s.summaries, [msg]) }));
              saveSnapshot();
            } else refreshMatchesSoon();
            break;
          case 'ready': ready = true; onReady(); break;
        }
      });
      socket.addEventListener('close', () => {
        if (ws !== socket) return;
        ws = null;
        if (!alive) return;
        setConn(navigator.onLine ? 'connecting' : 'offline', navigator.onLine ? 'Reconnecting' : 'Offline');
        const delay = Math.min(15000, 1000 * 2 ** retry++) * (0.75 + Math.random() * 0.5);
        timers.retry = window.setTimeout(async () => {
          if (navigator.onLine) {
            try {
              const old = get().lastSeq;
              await loadMatches(true);
              if (!get().match || get().lastSeq < old) await selectMatch('demo');
            } catch { /* connect() reports the state */ }
          }
          connect();
        }, delay);
      });
    }

    async function boot() {
      const snap = restoreSnapshot();
      try {
        await loadMatches(true);
        const s = get();
        const saved = read<string | null>(KEYS.match, null);
        const pick = !s.follow && s.matches.some((m) => sameId(m.id, saved)) ? saved! : liveMatch(s.matches)?.id;
        if (pick == null) update((x) => ({ ...x, status: 'ready', match: null, placeholder: 'No matches available', panelsLoading: false }));
        else if (snap && s.lastSeq > 0 && snap.match.id === pick) {
          await catchUp();
          const fresh = get().matches.find((m) => sameId(m.id, pick));
          if (fresh) mergeServerMatch(fresh);
        }
        else await selectMatch(pick);
      } catch (err) {
        update((x) => ({ ...x, offline: true }));
        if (snap) setBanner({ kind: 'offline', tone: 'offline', text: offlineText(snap.savedAt) });
        else {
          update((x) => ({
            ...x, status: 'error', placeholder: 'Fixture unavailable', panelsLoading: false,
            banner: {
              kind: 'notice', tone: 'warn', text: err instanceof Error && err.message ? err.message : 'Could not load matches.',
              action: { label: 'Retry', run: () => { setBanner(null); void boot(); } },
            },
          }));
        }
      }
      connect();
    }

    function start() {
      alive = true;
      const online = () => { retry = 0; if (get().match) connect(); else void boot(); };
      const offline = () => {
        setConn('offline', 'Offline');
        update((s) => ({ ...s, offline: true, banner: { kind: 'offline', tone: 'offline', text: offlineText() } }));
        ws?.close();
      };
      const stopMoment = () => {
        clear('moment');
        if (get().moment) update((s) => ({ ...s, moment: null }));
      };
      const motion = () => { if (reducedMotion.matches) stopMoment(); };
      const visible = () => {
        if (document.hidden) stopMoment();
        else if (!ws) { retry = 0; connect(); }
      };
      reducedMotion.addEventListener('change', motion);
      window.addEventListener('online', online);
      window.addEventListener('offline', offline);
      document.addEventListener('visibilitychange', visible);
      void boot();
      return () => {
        alive = false;
        reducedMotion.removeEventListener('change', motion);
        window.removeEventListener('online', online);
        window.removeEventListener('offline', offline);
        document.removeEventListener('visibilitychange', visible);
        for (const name of Object.keys(timers) as Array<keyof typeof timers>) clear(name);
        const socket = ws;
        ws = null;
        socket?.close();
      };
    }

    return {
      start,
      addChat,
      selectTab(tab: Tab) {
        if (tab !== get().activeTab) optionsRef.current.cancelVoice();
        update((s) => ({ ...s, activeTab: tab, unread: tab === 'chat' ? false : s.unread }));
      },
      chooseMatch(id: string) {
        const follow = sameId(liveMatch(get().matches)?.id, id);
        write(KEYS.match, follow ? null : id);
        update((s) => ({ ...s, follow }));
        void selectMatch(id);
      },
      setDraft(draft: string) {
        update((s) => ({ ...s, draft, pickNote: null }));
      },
      async lockPrediction(bucket: string | null) {
        const s = get();
        const p = s.match?.prediction;
        if (!p || !s.match) return;
        const auth = optionsRef.current.getAuth();
        if (!auth) { optionsRef.current.openAuth(); return; }
        if (!bucket || !(BUCKETS as readonly string[]).includes(bucket)) { update((x) => ({ ...x, pickNote: 'Pick a bucket first.' })); return; }
        update((x) => ({ ...x, pendingPick: true, pickNote: null }));
        try {
          await api(ROUTES.predictions(s.match.id), { method: 'POST', body: { innings: p.innings, over: p.over, bucket } });
          update((x) => {
            const entries = Object.entries({ ...x.picks, [pickKey(auth.user.id, p)]: bucket });
            const picks = Object.fromEntries(entries.slice(-MAX_PICKS));
            write(KEYS.picks, picks);
            return { ...x, picks, pendingPick: false };
          });
        } catch (err) {
          update((x) => ({ ...x, pendingPick: false, pickNote: err instanceof Error ? err.message : 'Could not lock the prediction.' }));
          if (err instanceof ApiError && err.status === 401) optionsRef.current.openAuth();
        }
      },
      async simulate() {
        const id = get().match?.id;
        if (!id) return;
        try {
          await api(ROUTES.simulate(id), { method: 'POST', body: {} });
        } catch (err) {
          setBanner({ kind: 'notice', tone: 'warn', text: err instanceof Error ? err.message : 'Could not bowl the next ball.' });
        }
      },
      notify(text: string) {
        setBanner({ kind: 'notice', tone: 'warn', text });
      },
    };
  }, []);

  useEffect(() => actions.start(), [actions]);

  return { state, actions };
}
