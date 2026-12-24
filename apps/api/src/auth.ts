import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import { clean, fail, text } from './http.js';
import type { Store } from './db/store.js';

export type User = { id: string; name: string; role: 'fan' | 'admin' };
const digest = (token: string) => createHash('sha256').update(token).digest('hex');
const passwordHash = (password: string) => hash(password, { memoryCost: 65536, timeCost: 2, parallelism: 1 });
const emailValue = (v: unknown) => text(v, 254).toLowerCase();
const validEmail = (email: string) => clean(email) && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
const tokenFrom = (value?: string) => value?.match(/^Bearer ([a-f0-9]{64})$/i)?.[1];

export function createAuth(store: Store) {
  let inFlight = 0;
  async function hashing<T>(fn: () => Promise<T>) {
    if (inFlight >= 4) fail(503, 'Authentication is busy. Try again shortly.');
    inFlight++;
    try { return await fn(); } finally { inFlight--; }
  }
  async function session(db: Pick<Store, 'run'>, user: User) {
    const token = randomBytes(32).toString('hex');
    const now = Date.now();
    await db.run('DELETE FROM sessions WHERE expires <= $1', now);
    await db.run('INSERT INTO sessions (token,user_id,expires) VALUES ($1,$2,$3)', digest(token), user.id, now + 7 * 86400000);
    return { token, user };
  }
  return {
    async authenticate(authorization?: string): Promise<User> {
      const token = tokenFrom(authorization);
      if (!token) fail(401, 'Sign in to continue.');
      const user = await store.one<User>('SELECT u.id,u.name,u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=$1 AND s.expires>$2', digest(token), Date.now());
      if (!user) fail(401, 'Your session expired. Sign in again.');
      return user;
    },
    async logout(authorization?: string) {
      const token = tokenFrom(authorization);
      if (!token) fail(401, 'Sign in to continue.');
      const row = await store.one('DELETE FROM sessions WHERE token=$1 AND expires>$2 RETURNING token', digest(token), Date.now());
      if (!row) fail(401, 'Your session expired. Sign in again.');
      return { ok: true };
    },
    async signIn(body: Record<string, unknown>, signup: boolean) {
      const email = emailValue(body.email), password = typeof body.password === 'string' ? body.password : '';
      if (!validEmail(email) || !password || password.length > 128) fail(400, 'Provide a valid email and password.');
      const row = await store.one<User & { password: string }>('SELECT id,name,role,password FROM users WHERE email=$1', email);
      if (signup) {
        const name = text(body.name, 50);
        if (!name || !clean(name) || password.length < 8) fail(400, 'Use a display name up to 50 characters and a password of 8–128 characters.');
        if (row) fail(409, 'An account already uses that email.');
        const hashed = await hashing(() => passwordHash(password));
        return store.tx(async db => {
          const user: User = { id: randomUUID(), name, role: 'fan' };
          const inserted = await db.one('INSERT INTO users (id,email,name,password,role) VALUES ($1,$2,$3,$4,$5) ON CONFLICT(email) DO NOTHING RETURNING id', user.id, email, name, hashed, user.role);
          if (!inserted) fail(409, 'An account already uses that email.');
          return session(db, user);
        });
      }
      if (!row) { await hashing(() => passwordHash(password)); fail(401, 'Email or password is incorrect.'); }
      if (!await hashing(() => verify(row.password, password))) fail(401, 'Email or password is incorrect.');
      return session(store, { id: row.id, name: row.name, role: row.role });
    },
    async initAdmin(admin?: { email: string; password: string }) {
      if (!admin) return;
      const email = emailValue(admin.email);
      if (!validEmail(email) || admin.password.length < 12 || admin.password.length > 128) throw new Error('Admin requires a valid email and a 12–128 character password');
      const existing = await store.one<User & { password: string }>('SELECT id,role,password FROM users WHERE email=$1', email);
      if (!existing) {
        await store.run("INSERT INTO users (id,email,name,password,role) VALUES ($1,$2,'Match admin',$3,'admin')", randomUUID(), email, await passwordHash(admin.password));
      } else {
        if (existing.role !== 'admin') throw new Error('Refusing to promote an existing fan to admin');
        if (!await verify(existing.password, admin.password)) {
          const hashed = await passwordHash(admin.password);
          await store.tx(async db => {
            await db.run('UPDATE users SET password=$1 WHERE id=$2', hashed, existing.id);
            await db.run('DELETE FROM sessions WHERE user_id=$1', existing.id);
          });
        }
      }
    }
  };
}
