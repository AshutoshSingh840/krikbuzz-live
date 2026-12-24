let registration: Promise<ServiceWorkerRegistration | null> | null = null;

export function registerServiceWorker() {
  registration ??= new Promise((resolve) => {
    if (!('serviceWorker' in navigator)) { resolve(null); return; }
    const register = () => navigator.serviceWorker.register('/sw.js').then(resolve, () => resolve(null));
    if (document.readyState === 'complete') register();
    else window.addEventListener('load', register, { once: true });
  });
  return registration;
}
