import { useCallback, useRef } from 'react';
import { AskPanel } from './components/AskPanel';
import { AuthDialog, type AuthDialogHandle } from './components/AuthDialog';
import { AdminBar } from './components/AdminBar';
import { Banner } from './components/Banner';
import { ChatPanel } from './components/ChatPanel';
import { FeedPanel } from './components/FeedPanel';
import { Fixture } from './components/Fixture';
import { LeaderboardPanel } from './components/LeaderboardPanel';
import { PredictionCard } from './components/PredictionCard';
import { ProfileMenu } from './components/ProfileMenu';
import { Scoreboard } from './components/Scoreboard';
import { Tabs } from './components/Tabs';
import { ThemeToggle } from './components/ThemeToggle';
import { useAuth } from './hooks/useAuth';
import { useMatchCentre } from './hooks/useMatchCentre';
import { usePush } from './hooks/usePush';
import { useVoice } from './hooks/useVoice';
import { pickKey, previousOver } from './lib/live';

export function App() {
  const { auth, authRef, setAuth, api, confirmation, showConfirmation } = useAuth();
  const voice = useVoice();
  const authDialog = useRef<AuthDialogHandle>(null);
  const authButton = useRef<HTMLButtonElement>(null);
  const openAuth = useCallback(() => authDialog.current?.open(), []);
  const getAuth = useCallback(() => authRef.current, [authRef]);

  const { state, actions } = useMatchCentre({ api, getAuth, openAuth, cancelVoice: voice.cancel });
  const push = usePush(api, auth, actions.notify);

  const { match, balls } = state;
  const user = auth?.user ?? null;
  const myPick = match?.prediction ? state.picks[pickKey(user?.id, match.prediction)] ?? null : null;

  return (
    <>
      <a className="skip" href="#main">Skip to match centre</a>
      <header className="masthead">
        <div className="wrap mh-row">
          <div className="mh-identity">
            <a className="brand" href="/" aria-label="KrikBuzz Live home">
              <span className="brand-mark" aria-hidden="true"></span>
              <span className="brand-word">Krik<b>Buzz</b></span>
            </a>
            <span id="conn" className="conn" data-state={state.conn.state} role="status" aria-live="polite">
              <span className="conn-label">{state.conn.label}</span>
            </span>
          </div>
          <div className="mh-actions">
            <button
              id="push-btn" className="btn btn-ghost" type="button" aria-label="Wicket alerts" aria-pressed={push.on}
              hidden={push.hidden} disabled={push.disabled} onClick={() => void push.toggle()}
            >
              <svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <path d="M5 8a5 5 0 0 1 10 0c0 4 1.5 5 1.5 6h-13c0-1 1.5-2 1.5-6Zm3.5 9a1.8 1.8 0 0 0 3 0" />
              </svg>
            </button>
            <ThemeToggle />
            <ProfileMenu
              auth={auth} getAuth={getAuth} api={api} authButton={authButton} openAuth={openAuth}
              signedOut={() => { setAuth(null); showConfirmation('You’re signed out.'); }}
            />
          </div>
        </div>
      </header>

      <Banner banner={state.banner} />

      <main id="main" className="wrap layout">
        <div className="col-main">
          <Fixture match={match} matches={state.matches} connection={state.conn.state} placeholder={state.placeholder} onChoose={actions.chooseMatch} />
          <Scoreboard match={match} balls={balls} status={state.status} announce={state.announce} moment={state.moment} connection={state.conn.state} api={api} />
          <AdminBar visible={user?.role === 'admin'} onSimulate={actions.simulate} />
          <PredictionCard
            prediction={match?.prediction}
            previous={previousOver(balls, match?.score?.innings)}
            myPick={myPick}
            draft={state.draft}
            signedIn={!!auth}
            pending={state.pendingPick}
            note={state.pickNote}
            onDraft={actions.setDraft}
            onLock={(bucket) => void actions.lockPrediction(bucket)}
          />
        </div>

        <div className="col-side">
          <Tabs active={state.activeTab} unread={state.unread} onSelect={actions.selectTab} />
          <FeedPanel
            active={state.activeTab === 'feed'} match={match} balls={balls} summaries={state.summaries}
            loading={state.panelsLoading} unavailable={state.status === 'error'}
          />
          <ChatPanel
            key={`chat-${match?.id ?? ''}`} active={state.activeTab === 'chat'} match={match} messages={state.chat}
            loading={state.panelsLoading} me={user} offline={state.offline} api={api} voice={voice}
            onSent={actions.addChat} openAuth={openAuth}
          />
          <LeaderboardPanel active={state.activeTab === 'board'} rows={state.leaderboard} me={user} loading={state.panelsLoading} />
          <AskPanel key={`ask-${match?.id ?? ''}`} active={state.activeTab === 'ask'} match={match} api={api} voice={voice} openAuth={openAuth} />
        </div>
      </main>

      <footer className="foot wrap">
        <p>KrikBuzz Live · demo simulation. Over numbers shown 1-based; deliveries in cricket notation.</p>
      </footer>

      <div id="auth-confirmation" className="auth-confirmation" role="status" aria-atomic="true" data-show={confirmation ? 'true' : undefined}>
        {confirmation}
      </div>

      <AuthDialog ref={authDialog} api={api} getAuth={getAuth} setAuth={setAuth} authButton={authButton} confirm={showConfirmation} />
    </>
  );
}
