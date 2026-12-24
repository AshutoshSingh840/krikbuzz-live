export const KEYS = { auth: 'kb:auth', picks: 'kb:picks', snapshot: 'kb:snapshot:v1', match: 'kb:match' } as const;
export const photoKey = (userId: string) => `kb:avatar:${userId}`;

export function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw == null ? fallback : (JSON.parse(raw) ?? fallback);
  } catch {
    return fallback;
  }
}

export function write(key: string, value: unknown) {
  try {
    if (value == null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch { /* storage full or disabled: the live view still works */ }
}
