import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { ROUTES, type Api } from '../lib/api';
import { initials } from '../lib/format';
import type { Auth } from '../lib/types';
import { useProfilePhoto } from '../hooks/useProfilePhoto';
import { Avatar } from './Avatar';

const EXIT_MS = 200;
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Props = {
  auth: Auth | null;
  getAuth: () => Auth | null;
  api: Api;
  authButton: RefObject<HTMLButtonElement | null>;
  openAuth: () => void;
  signedOut: () => void;
};

export function ProfileMenu({ auth, getAuth, api, authButton, openAuth, signedOut }: Props) {
  const user = auth?.user ?? null;
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [exiting, setExiting] = useState(false);
  const [signOutError, setSignOutError] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const choose = useRef<HTMLButtonElement>(null);
  const photo = useProfilePhoto(user?.id ?? null);
  const label = user?.name ?? 'Sign in';
  const short = user ? initials(user.name) : '';

  const close = (restoreFocus = false) => {
    setOpen(false);
    setSignOutError('');
    setExiting(false);
    if (restoreFocus) authButton.current?.focus();
  };

  // Signing out (or a revoked session) hides the panel; return focus to the account button if it was inside.
  useLayoutEffect(() => {
    if (user) return;
    if (panel.current?.contains(document.activeElement)) authButton.current?.focus();
    close();
  }, [user]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return;
    const outside = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) close();
    };
    document.addEventListener('click', outside);
    return () => document.removeEventListener('click', outside);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const signOut = async () => {
    const current = getAuth();
    if (!current || signingOut) return;
    setSigningOut(true);
    setSignOutError('');
    try {
      await api(ROUTES.logout, { method: 'POST', signal: AbortSignal.timeout(8000) });
      if (getAuth() !== current) return;
      if (!reducedMotion()) {
        setExiting(true);
        await wait(EXIT_MS);
      }
      if (getAuth() !== current) return;
      if (root.current?.contains(document.activeElement)) authButton.current?.focus();
      signedOut();
    } catch {
      if (getAuth() === current) setSignOutError('Could not sign out. Check your connection and try again.');
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <div
      id="profile"
      className="profile"
      ref={root}
      onBlur={(event) => {
        if (open && event.relatedTarget && !root.current?.contains(event.relatedTarget as Node)) close();
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return;
        event.preventDefault();
        close(true);
      }}
    >
      <button
        id="auth-btn"
        ref={authButton}
        className="btn btn-ghost btn-sm"
        type="button"
        data-auth={String(!!user)}
        aria-label={user ? `Profile: ${label}` : undefined}
        aria-controls={user ? 'profile-panel' : undefined}
        aria-expanded={user ? open : undefined}
        onClick={() => (user ? (open ? close() : setOpen(true)) : openAuth())}
      >
        <Avatar id="profile-mini" url={photo.url} initials={short} hidden={!user} />
        <span id="profile-label">{label}</span>
      </button>
      <div id="profile-panel" ref={panel} className="profile-panel" hidden={!user || !open} data-signing-out={exiting ? 'complete' : undefined}>
        <p className="profile-kicker">Account</p>
        <p id="profile-name" className="profile-name">{user?.name ?? ''}</p>
        <section className="profile-picture" aria-labelledby="profile-picture-title">
          <h2 id="profile-picture-title">Profile picture</h2>
          <div className="profile-picture-row">
            <Avatar id="profile-preview" url={photo.url} initials={short} />
            <div className="profile-picture-actions">
              <button
                id="profile-choose"
                ref={choose}
                className="btn btn-sm profile-choose"
                type="button"
                aria-disabled={photo.busy ? 'true' : undefined}
                onClick={() => { if (user && !photo.busy) fileInput.current?.click(); }}
              >
                {photo.url ? 'Change photo' : 'Add photo'}
              </button>
              <button
                id="profile-remove"
                className="profile-remove"
                type="button"
                hidden={!photo.url}
                disabled={photo.busy}
                onClick={() => {
                  choose.current?.focus();
                  photo.remove();
                }}
              >
                Remove photo
              </button>
            </div>
          </div>
          <input
            type="file"
            id="profile-file"
            ref={fileInput}
            accept="image/jpeg,image/png,image/webp"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              void photo.choose(file);
            }}
          />
          <p className="profile-local">Saved in this browser only</p>
          <p id="profile-picture-status" className="profile-picture-status" role="status" data-error={String(photo.error)}>{photo.status}</p>
        </section>
        <button
          id="sign-out"
          className="btn btn-sm profile-sign-out"
          type="button"
          aria-disabled={signingOut ? 'true' : undefined}
          onClick={() => void signOut()}
        >
          {signingOut ? 'Signing out…' : 'Sign out'}
        </button>
        <p id="sign-out-error" className="form-error" role="alert">{signOutError}</p>
      </div>
    </div>
  );
}
