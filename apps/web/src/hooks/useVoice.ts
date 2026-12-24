import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

type RecognitionResultEvent = Event & { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> };
type RecognitionErrorEvent = Event & { error?: string };
type Recognition = EventTarget & { lang: string; interimResults: boolean; start(): void; stop(): void; abort(): void };
type RecognitionConstructor = new () => Recognition;

declare global {
  interface Window {
    SpeechRecognition?: RecognitionConstructor;
    webkitSpeechRecognition?: RecognitionConstructor;
  }
}

export type VoiceTarget = 'chat' | 'ask';

export type DictationOptions = {
  draft: string;
  maxLength: number;
  onText: (value: string) => void;
  onFinal?: (value: string) => void;
  onError: (message: string) => void;
};

type Session = { rec: Recognition; target: VoiceTarget; stopping: boolean; stopTimer?: number } & DictationOptions;

const ERRORS: Record<string, string> = {
  'not-allowed': 'Microphone access was blocked.',
  'service-not-allowed': 'Speech recognition is blocked in this browser.',
  'audio-capture': 'No microphone is available.',
  'no-speech': 'No speech was heard. Try again.',
  network: 'Speech recognition could not connect. Try again or type instead.',
};

export type Voice = {
  supported: boolean;
  listening: VoiceTarget | null;
  isActive: (target: VoiceTarget) => boolean;
  toggle: (target: VoiceTarget, options: DictationOptions) => void;
  cancel: () => void;
};

export function useVoice(): Voice {
  const Ctor = typeof window === 'undefined' ? undefined : window.SpeechRecognition ?? window.webkitSpeechRecognition;
  const session = useRef<Session | null>(null);
  const [listening, setListening] = useState<VoiceTarget | null>(null);

  const finish = useCallback((s: Session) => {
    if (session.current !== s) return;
    window.clearTimeout(s.stopTimer);
    session.current = null;
    setListening(null);
  }, []);

  const cancel = useCallback(() => {
    const s = session.current;
    if (!s) return;
    finish(s);
    try { s.rec.abort(); } catch { /* the browser already closed the session */ }
  }, [finish]);

  const stop = useCallback((s: Session) => {
    if (s.stopping) return;
    s.stopping = true;
    setListening(null);
    // stop() lets the recognizer finalize words already spoken; release a session that never ends.
    s.stopTimer = window.setTimeout(() => { if (session.current === s) cancel(); }, 2500);
    try { s.rec.stop(); } catch { cancel(); }
  }, [cancel]);

  const toggle = useCallback((target: VoiceTarget, options: DictationOptions) => {
    if (!Ctor) return;
    if (session.current?.target === target) { stop(session.current); return; }
    cancel();
    options.onError('');
    try {
      const rec = new Ctor();
      const s: Session = { rec, target, stopping: false, ...options };
      session.current = s;
      rec.lang = navigator.language || 'en-IN';
      rec.interimResults = true;
      rec.addEventListener('result', (event) => {
        const { results } = event as RecognitionResultEvent;
        if (session.current !== s || !results.length) return;
        const transcript = Array.from(results, (item) => item[0].transcript.trim()).filter(Boolean).join(' ');
        if (!transcript) return;
        const value = [s.draft.trimEnd(), transcript].filter(Boolean).join(' ').slice(0, s.maxLength);
        s.onText(value);
        if (s.onFinal && Array.from(results).every((item) => item.isFinal)) {
          // End the session first so a repeated final result cannot submit twice.
          cancel();
          s.onFinal(value);
        }
      });
      rec.addEventListener('error', (event) => {
        if (session.current !== s) return;
        finish(s);
        const code = (event as RecognitionErrorEvent).error ?? '';
        if (code === 'aborted' || (s.stopping && code === 'no-speech')) return;
        s.onError(ERRORS[code] ?? 'Voice input stopped. Try again or type instead.');
      });
      rec.addEventListener('end', () => finish(s));
      setListening(target);
      rec.start();
    } catch {
      cancel();
      options.onError('Could not start voice input. Try again or type instead.');
    }
  }, [Ctor, cancel, finish, stop]);

  useEffect(() => {
    window.addEventListener('pagehide', cancel);
    return () => { window.removeEventListener('pagehide', cancel); cancel(); };
  }, [cancel]);

  const isActive = useCallback((target: VoiceTarget) => session.current?.target === target, []);

  return useMemo(() => ({ supported: !!Ctor, listening, isActive, toggle, cancel }), [Ctor, listening, isActive, toggle, cancel]);
}
