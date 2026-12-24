export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export function fail(status: number, message: string): never { throw new ApiError(status, message); }
export const text = (value: unknown, max: number) => typeof value === 'string' && value.length <= max ? value.trim() : '';
export const integer = (value: unknown) => (typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value))) && Number.isSafeInteger(Number(value)) && Number(value) >= 0 ? Number(value) : -1;
export const clean = (value: string) => !/[\p{Cc}\p{Cf}]/u.test(value);
export function limiter() {
  const entries = new Map<string, { usage: number; reset: number }>();
  return (key: string, max: number, ms: number) => {
    const now = Date.now();
    let entry = entries.get(key);
    if (!entry || entry.reset <= now) {
      if (entries.size > 20_000) for (const [id, value] of entries) if (value.reset <= now) entries.delete(id);
      if (entries.size >= 25_000 && !entries.has(key)) fail(503, 'Request limit reached. Try again shortly.');
      entries.set(key, entry = { usage: 0, reset: now + ms });
    }
    if (++entry.usage > max) fail(429, 'Too many attempts. Try again shortly.');
  };
}
