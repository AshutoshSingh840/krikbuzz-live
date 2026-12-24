import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createApi } from '../lib/api';
import { KEYS, read, write } from '../lib/storage';
import type { Auth } from '../lib/types';

const CONFIRMATION_MS = 4500;

function storedAuth(): Auth | null {
  const auth = read<Auth | null>(KEYS.auth, null);
  return auth && typeof auth.token === 'string' && auth.user && typeof auth.user.id === 'string' ? auth : null;
}

export function useAuth() {
  const [auth, setAuthState] = useState<Auth | null>(storedAuth);
  const [confirmation, setConfirmation] = useState('');
  const authRef = useRef(auth);
  const confirmationTimer = useRef(0);

  const clearConfirmation = useCallback(() => {
    window.clearTimeout(confirmationTimer.current);
    setConfirmation('');
  }, []);

  const showConfirmation = useCallback((message: string) => {
    window.clearTimeout(confirmationTimer.current);
    setConfirmation(message);
    confirmationTimer.current = window.setTimeout(() => setConfirmation(''), CONFIRMATION_MS);
  }, []);

  const setAuth = useCallback((next: Auth | null) => {
    if (!next) clearConfirmation();
    authRef.current = next;
    write(KEYS.auth, next);
    setAuthState(next);
  }, [clearConfirmation]);

  const api = useMemo(() => createApi(
    () => authRef.current?.token ?? null,
    (token) => { if (authRef.current?.token === token) setAuth(null); },
  ), [setAuth]);

  useEffect(() => () => window.clearTimeout(confirmationTimer.current), []);

  return { auth, authRef, setAuth, api, confirmation, showConfirmation, clearConfirmation };
}
