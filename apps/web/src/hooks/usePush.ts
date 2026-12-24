import { useCallback, useEffect, useRef, useState } from 'react';
import { ROUTES, type Api } from '../lib/api';
import { registerServiceWorker } from '../lib/serviceWorker';
import type { Auth } from '../lib/types';

const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

async function currentSubscription() {
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}

export function usePush(api: Api, auth: Auth | null, notify: (message: string) => void) {
  const [key, setKey] = useState<string | null>(null);
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const authRef = useRef(auth);
  authRef.current = auth;

  const disable = useCallback(async (server: boolean) => {
    const sub = supported() ? await currentSubscription().catch(() => null) : null;
    if (sub) {
      if (server && authRef.current) await api(ROUTES.pushUnsubscribe, { method: 'POST', body: { endpoint: sub.endpoint } }).catch(() => {});
      if (!(await sub.unsubscribe().catch(() => false))) throw new Error('Wicket alerts could not be turned off. Try again.');
    }
    setOn(false);
  }, [api]);

  useEffect(() => {
    if (!supported()) return;
    let cancelled = false;
    void registerServiceWorker().then(async (reg) => {
      if (!reg || cancelled) return;
      try {
        const { publicKey } = await api<{ publicKey?: string | null }>(ROUTES.pushKey);
        if (cancelled || !publicKey) return;
        setKey(publicKey);
        const sub = await currentSubscription();
        if (sub && authRef.current && Notification.permission === 'granted') {
          await api(ROUTES.pushSubscribe, { method: 'POST', body: { subscription: sub.toJSON() } });
          if (!cancelled) setOn(true);
        }
      } catch { if (!cancelled) setOn(false); }
    });
    return () => { cancelled = true; };
  }, [api]);

  // A signed-out device must stop receiving alerts; the push service then reports the old endpoint as gone.
  const hadAuth = useRef(!!auth);
  useEffect(() => {
    if (hadAuth.current && !auth) void disable(false).catch(() => setOn(false));
    hadAuth.current = !!auth;
  }, [auth, disable]);

  const toggle = useCallback(async () => {
    if (busy || !key) return;
    setBusy(true);
    try {
      if (on) await disable(true);
      else {
        if (await Notification.requestPermission() !== 'granted') throw new Error('Allow notifications in your browser to get wicket alerts.');
        const reg = await navigator.serviceWorker.ready;
        const sub = await reg.pushManager.getSubscription() ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
        try {
          await api(ROUTES.pushSubscribe, { method: 'POST', body: { subscription: sub.toJSON() } });
        } catch (err) {
          await sub.unsubscribe().catch(() => {});
          throw err;
        }
        setOn(true);
      }
    } catch (err) {
      notify(err instanceof Error && err.message ? err.message : 'Wicket alerts could not be changed.');
    } finally {
      setBusy(false);
    }
  }, [api, busy, disable, key, notify, on]);

  const available = supported();
  return {
    hidden: !key || !auth || !available,
    disabled: busy || (available && Notification.permission === 'denied'),
    on,
    toggle,
  };
}
