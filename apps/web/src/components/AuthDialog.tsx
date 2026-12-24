import { useImperativeHandle, useRef, useState, type FormEvent, type Ref, type RefObject } from 'react';
import { ROUTES, type Api } from '../lib/api';
import type { Auth } from '../lib/types';

export type AuthDialogHandle = { open: () => void };
type Mode = 'login' | 'signup';

const EXIT_MS = 200;
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

type Props = {
  ref: Ref<AuthDialogHandle>;
  api: Api;
  getAuth: () => Auth | null;
  setAuth: (auth: Auth) => void;
  authButton: RefObject<HTMLButtonElement | null>;
  confirm: (message: string) => void;
};

export function AuthDialog({ ref, api, getAuth, setAuth, authButton, confirm }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const email = useRef<HTMLInputElement>(null);
  const version = useRef(0);
  const modeAfterClose = useRef<Mode | null>(null);
  const [mode, setMode] = useState<Mode>('login');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [signedIn, setSignedIn] = useState(false);
  const [exiting, setExiting] = useState(false);
  const [fields, setFields] = useState({ name: '', email: '', password: '' });

  const signup = mode === 'signup';
  const title = signup ? 'Create account' : 'Sign in';

  const switchMode = (next: Mode) => {
    setMode(next);
    setError('');
    setSignedIn(false);
  };

  useImperativeHandle(ref, () => ({
    open() {
      const el = dialog.current;
      if (!el) return;
      switchMode(mode);
      if (!el.open) {
        if (typeof el.showModal === 'function') el.showModal();
        else el.setAttribute('open', '');
      }
      email.current?.focus();
    },
  }));

  const reset = () => {
    version.current++;
    setExiting(false);
    setBusy(false);
    setFields((f) => ({ ...f, password: '' }));
    switchMode(modeAfterClose.current ?? mode);
    modeAfterClose.current = null;
  };

  const finish = async (auth: Auth, run: number, created: boolean) => {
    setAuth(auth);
    modeAfterClose.current = 'login';
    setSignedIn(true);
    if (!reducedMotion()) {
      setExiting(true);
      await new Promise((resolve) => setTimeout(resolve, EXIT_MS));
    }
    if (dialog.current?.open && run === version.current) {
      dialog.current.close();
      authButton.current?.focus({ preventScroll: true });
    }
    if (getAuth() === auth) confirm(created ? 'Account created. You’re signed in.' : 'You’re signed in.');
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !form.current?.reportValidity()) return;
    const run = version.current;
    const body: Record<string, string> = { email: fields.email.trim(), password: fields.password };
    if (signup) body.name = fields.name.trim();
    setBusy(true);
    setError('');
    try {
      const data = await api<Auth>(signup ? ROUTES.signup : ROUTES.login, { method: 'POST', body });
      if (run !== version.current || !dialog.current?.open) return;
      await finish({ token: data.token, user: data.user }, run, signup);
    } catch (err) {
      if (run === version.current) setError(err instanceof Error ? err.message : 'Could not sign in.');
    } finally {
      if (run === version.current) setBusy(false);
    }
  };

  const field = (key: keyof typeof fields) => ({
    value: fields[key],
    onChange: (e: { target: { value: string } }) => setFields((f) => ({ ...f, [key]: e.target.value })),
  });

  return (
    <dialog
      id="auth-dialog"
      ref={dialog}
      className="sheet"
      aria-labelledby="auth-title"
      data-signing-in={exiting ? 'complete' : undefined}
      onClose={reset}
      onClick={(e) => { if (e.target === dialog.current) dialog.current.close(); }}
    >
      <form id="auth-form" ref={form} method="dialog" noValidate onSubmit={submit}>
        <div className="sheet-head">
          <h2 id="auth-title">{title}</h2>
          <button type="button" className="btn btn-icon close" id="auth-close" aria-label="Close" onClick={() => dialog.current?.close()}>
            <span aria-hidden="true">×</span>
          </button>
        </div>
        <div className="seg" id="auth-modes" role="group" aria-label="Account">
          {(['login', 'signup'] as const).map((m) => (
            <button key={m} type="button" data-mode={m} aria-pressed={mode === m} disabled={busy} onClick={() => { if (!busy) switchMode(m); }}>
              {m === 'login' ? 'Sign in' : 'Create account'}
            </button>
          ))}
        </div>
        <div className="field" id="name-field" hidden={!signup}>
          <label htmlFor="auth-name">Display name</label>
          <input id="auth-name" name="name" autoComplete="nickname" maxLength={40} disabled={!signup} required={signup} {...field('name')} />
        </div>
        <div className="field" id="email-field">
          <label htmlFor="auth-email">Email</label>
          <input id="auth-email" ref={email} name="email" type="email" autoComplete="email" required {...field('email')} />
        </div>
        <div className="field" id="password-field">
          <label htmlFor="auth-password">Password</label>
          <input
            id="auth-password" name="password" type="password" required minLength={8}
            autoComplete={signup ? 'new-password' : 'current-password'} {...field('password')}
          />
        </div>
        <p id="auth-error" className="form-error" role="alert">{error}</p>
        <button className="btn btn-primary btn-block" type="submit" id="auth-submit" disabled={busy}>{signedIn ? 'Signed in' : title}</button>
      </form>
    </dialog>
  );
}
