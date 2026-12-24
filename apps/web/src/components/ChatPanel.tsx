import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError, ROUTES, type Api } from '../lib/api';
import { isoTime, timeLabel } from '../lib/format';
import type { ChatMessage, Match, User } from '../lib/types';
import type { Voice } from '../hooks/useVoice';
import { MicButton } from './MicButton';

const MAX = 280;

type Props = {
  active: boolean;
  match: Match | null;
  messages: ChatMessage[];
  loading: boolean;
  me: User | null;
  offline: boolean;
  api: Api;
  voice: Voice;
  onSent: (message: ChatMessage) => void;
  openAuth: () => void;
};

export function ChatPanel({ active, match, messages, loading, me, offline, api, voice, onSent, openAuth }: Props) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const nearBottom = useRef(true);

  const unavailable = !me || offline || !match;

  useLayoutEffect(() => {
    if (nearBottom.current && body.current) body.current.scrollTop = body.current.scrollHeight;
  }, [messages]);

  useLayoutEffect(() => {
    if (active && body.current) body.current.scrollTop = body.current.scrollHeight;
  }, [active]);

  useEffect(() => {
    if ((unavailable || sending) && voice.isActive('chat')) voice.cancel();
  }, [unavailable, sending, voice]);

  const trackScroll = () => {
    const el = body.current;
    if (el) nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    const value = text.trim();
    if (!value || !match) return;
    if (!me) { openAuth(); return; }
    if (voice.isActive('chat')) voice.cancel();
    setSending(true);
    try {
      const { message } = await api<{ message: ChatMessage }>(ROUTES.chat(match.id), { method: 'POST', body: { text: value } });
      setText('');
      nearBottom.current = true;
      onSent(message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send the message.');
      if (err instanceof ApiError && err.status === 401) openAuth();
    } finally {
      setSending(false);
      if (input.current && !input.current.disabled) input.current.focus();
    }
  };

  return (
    <section id="panel-chat" role="tabpanel" aria-labelledby="tab-chat" className="panel chat-panel" data-active={String(active)}>
      <header className="chat-head">
        <h2>Fan chat</h2>
        <span className="chat-mark" aria-hidden="true"></span>
      </header>
      <div id="chat-body" ref={body} className="chat-body" role="log" aria-label="Fan messages" tabIndex={0} onScroll={trackScroll}>
        {messages.length ? (
          <ol className="chat-list">
            {messages.map((m) => (
              <li key={m.id} className={me && m.name === me.name ? 'msg mine' : 'msg'}>
                <p className="msg-meta"><b>{m.name}</b> <time dateTime={isoTime(m.createdAt)}>{timeLabel(m.createdAt)}</time></p>
                <p className="msg-text">{m.text}</p>
              </li>
            ))}
          </ol>
        ) : (
          <p className="empty">{loading ? 'Loading chat…' : 'No messages yet. Start the conversation.'}</p>
        )}
      </div>
      <footer className="chat-dock">
        <form id="chat-form" className="composer" onSubmit={submit}>
          <label htmlFor="chat-input" className="sr-only">Message</label>
          <input
            id="chat-input" ref={input} name="text" maxLength={MAX} autoComplete="off" value={text}
            disabled={unavailable}
            placeholder={!me ? 'Sign in to chat' : offline ? 'Chat is offline' : 'Write a message…'}
            onChange={(e) => { if (voice.isActive('chat')) voice.cancel(); setText(e.target.value); }}
          />
          <MicButton
            voice={voice} target="chat" inputId="chat-input" label="Dictate message" disabled={unavailable || sending}
            options={() => ({ draft: text, maxLength: MAX, onText: setText, onError: setError })}
          />
          <button className="btn btn-primary chat-send" type="submit" aria-label="Send message" disabled={unavailable || sending}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5m-6 6 6-6 6 6" /></svg>
          </button>
        </form>
        <p id="chat-error" className="form-error" role="alert">{error}</p>
      </footer>
    </section>
  );
}
