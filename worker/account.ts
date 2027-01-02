/**
 * Accounts: email + password registration and sign-in, plus per-account saved data.
 *
 * Storage uses Durable Objects with SQLite, so `wrangler deploy` creates everything
 * automatically (no database to set up by hand):
 *  - AccountDO  (one per email)   password hash and user id
 *  - SessionDO  (one per session) user id and email for a login cookie
 *  - UserDataDO (one per user)    the learner's saved data, one entry per browser key
 */
import { z } from 'zod';
import type { Env } from './ai';

const SESSION_COOKIE = 'edupath_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const PBKDF2_ITERATIONS = 100_000; // Workers' maximum for PBKDF2
const MAX_SYNC_CHARS = 4_000_000;
const MAX_SYNC_ITEMS = 300;
const MAX_VALUE_BYTES = 1_900_000; // Durable Object values are capped at 2 MB

interface DoId {
  toString(): string;
}
interface DoStub {
  fetch(input: string, init?: RequestInit): Promise<Response>;
}
interface DoNamespace {
  idFromName(name: string): DoId;
  get(id: DoId): DoStub;
}
interface DoState {
  storage: {
    get<T = unknown>(key: string): Promise<T | undefined>;
    put(key: string, value: unknown): Promise<void>;
    delete(key: string | string[]): Promise<unknown>;
    list<T = unknown>(options?: { prefix?: string }): Promise<Map<string, T>>;
  };
}

export interface AccountEnv extends Env {
  ACCOUNTS?: DoNamespace;
  SESSIONS?: DoNamespace;
  USER_DATA?: DoNamespace;
}

interface AccountRecord {
  userId: string;
  email: string;
  salt: string;
  hash: string;
}

interface SessionRecord {
  userId: string;
  email: string;
  expiresAt: number;
}

// ---------- Durable Objects ----------

/** Holds the password hash for one email address. */
export class AccountDO {
  constructor(private state: DoState) {}

  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path === '/create' && request.method === 'POST') {
      const existing = await this.state.storage.get<AccountRecord>('record');
      if (existing) return new Response('exists', { status: 409 });
      const record = (await request.json()) as AccountRecord;
      await this.state.storage.put('record', record);
      return new Response('ok', { status: 201 });
    }
    if (path === '/get') {
      const record = await this.state.storage.get<AccountRecord>('record');
      if (!record) return new Response('missing', { status: 404 });
      return Response.json(record);
    }
    return new Response('not found', { status: 404 });
  }
}

/** One login session, looked up by a hash of the session cookie. */
export class SessionDO {
  constructor(private state: DoState) {}

  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path === '/create' && request.method === 'POST') {
      await this.state.storage.put('record', (await request.json()) as SessionRecord);
      return new Response('ok', { status: 201 });
    }
    if (path === '/get') {
      const record = await this.state.storage.get<SessionRecord>('record');
      if (!record || record.expiresAt < Date.now()) {
        if (record) await this.state.storage.delete('record');
        return new Response('missing', { status: 404 });
      }
      return Response.json(record);
    }
    if (path === '/delete' && request.method === 'POST') {
      await this.state.storage.delete('record');
      return new Response('ok');
    }
    return new Response('not found', { status: 404 });
  }
}

/** A user's saved data. Each browser key is stored as its own JSON string. */
export class UserDataDO {
  constructor(private state: DoState) {}

  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path === '/items' && request.method === 'GET') {
      const rows = await this.state.storage.list<string>({ prefix: 'i:' });
      const items: Record<string, string> = {};
      for (const [storageKey, value] of rows) {
        items[storageKey.slice(2)] = value;
      }
      return Response.json({ items });
    }
    if (path === '/items' && request.method === 'PUT') {
      const body = (await request.json()) as { items: Record<string, string | null> };
      for (const [key, value] of Object.entries(body.items)) {
        if (value === null) {
          await this.state.storage.delete(`i:${key}`);
        } else {
          await this.state.storage.put(`i:${key}`, value);
        }
      }
      return Response.json({ saved: Object.keys(body.items).length });
    }
    return new Response('not found', { status: 404 });
  }
}

// ---------- Helpers ----------

const emailSchema = z.string().trim().toLowerCase().email().max(254);
const credentialsSchema = z.object({
  email: emailSchema,
  password: z.string().min(8, 'Password must be at least 8 characters.').max(200),
});
const syncSchema = z.object({
  items: z.record(z.string().regex(/^[A-Za-z0-9_]{1,80}$/), z.string().nullable()),
});

class AccountError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

function randomToken(bytes = 32): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return toBase64(buf).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function hashPassword(password: string, salt: BufferSource): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ITERATIONS },
    key,
    256,
  );
  return toBase64(new Uint8Array(bits));
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function doStub(ns: DoNamespace | undefined, name: string): DoStub {
  if (!ns) throw new AccountError(503, 'Accounts are not configured on this server yet.');
  return ns.get(ns.idFromName(name));
}

function readCookie(request: Request): string | null {
  const header = request.headers.get('cookie') ?? '';
  for (const part of header.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === SESSION_COOKIE) {
      const token = rest.join('=');
      return /^[A-Za-z0-9_-]{20,100}$/.test(token) ? token : null;
    }
  }
  return null;
}

function sessionCookie(token: string, maxAgeSeconds: number): string {
  return `${SESSION_COOKIE}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAgeSeconds}`;
}

async function createSession(env: AccountEnv, userId: string, email: string): Promise<string> {
  const token = randomToken(32);
  const record: SessionRecord = { userId, email, expiresAt: Date.now() + SESSION_TTL_MS };
  const res = await doStub(env.SESSIONS, await sha256Hex(token)).fetch('https://session/create', {
    method: 'POST',
    body: JSON.stringify(record),
  });
  if (!res.ok) throw new AccountError(500, 'Could not start a session. Please try again.');
  return token;
}

async function currentSession(request: Request, env: AccountEnv): Promise<SessionRecord | null> {
  const token = readCookie(request);
  if (!token) return null;
  const res = await doStub(env.SESSIONS, await sha256Hex(token)).fetch('https://session/get');
  if (!res.ok) return null;
  return (await res.json()) as SessionRecord;
}

async function requireSession(request: Request, env: AccountEnv): Promise<SessionRecord> {
  const session = await currentSession(request, env);
  if (!session) throw new AccountError(401, 'Please sign in to continue.');
  return session;
}

async function readJsonBody<S extends z.ZodType>(request: Request, schema: S, maxChars: number, message: string) {
  const raw = await request.text();
  if (raw.length > maxChars) throw new AccountError(413, 'Request is too large.');
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new AccountError(400, message);
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new AccountError(400, parsed.error.issues[0]?.message ?? message);
  return parsed.data as z.output<S>;
}

// ---------- Routes ----------

async function register(request: Request, env: AccountEnv): Promise<Response> {
  const { email, password } = await readJsonBody(
    request,
    credentialsSchema,
    2_000,
    'Enter a valid email and a password of at least 8 characters.',
  );
  const account = doStub(env.ACCOUNTS, email);
  const saltBytes = new Uint8Array(16);
  crypto.getRandomValues(saltBytes);
  const record: AccountRecord = {
    userId: `usr_${randomToken(16)}`,
    email,
    salt: toBase64(saltBytes),
    hash: await hashPassword(password, saltBytes),
  };
  const created = await account.fetch('https://account/create', { method: 'POST', body: JSON.stringify(record) });
  if (created.status === 409) {
    throw new AccountError(409, 'An account with this email already exists. Sign in instead.');
  }
  if (!created.ok) throw new AccountError(500, 'Could not create the account. Please try again.');
  const token = await createSession(env, record.userId, email);
  return json({ user: { id: record.userId, email } }, 201, {
    'Set-Cookie': sessionCookie(token, SESSION_TTL_MS / 1000),
  });
}

async function login(request: Request, env: AccountEnv): Promise<Response> {
  const { email, password } = await readJsonBody(request, credentialsSchema, 2_000, 'Enter your email and password.');
  const res = await doStub(env.ACCOUNTS, email).fetch('https://account/get');
  const wrong = new AccountError(401, 'Email or password is incorrect.');
  if (!res.ok) {
    // Spend the same time as a real check so unknown emails cannot be detected by timing.
    await hashPassword(password, new Uint8Array(16));
    throw wrong;
  }
  const record = (await res.json()) as AccountRecord;
  const salt = Uint8Array.from(atob(record.salt), (c) => c.charCodeAt(0));
  const candidate = await hashPassword(password, salt);
  if (!constantTimeEqual(candidate, record.hash)) throw wrong;
  const token = await createSession(env, record.userId, record.email);
  return json({ user: { id: record.userId, email: record.email } }, 200, {
    'Set-Cookie': sessionCookie(token, SESSION_TTL_MS / 1000),
  });
}

async function logout(request: Request, env: AccountEnv): Promise<Response> {
  const token = readCookie(request);
  if (token) {
    await doStub(env.SESSIONS, await sha256Hex(token)).fetch('https://session/delete', { method: 'POST' });
  }
  return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie('', 0) });
}

async function me(request: Request, env: AccountEnv): Promise<Response> {
  const session = await currentSession(request, env);
  if (!session) return json({ error: 'Not signed in.' }, 401);
  return json({ user: { id: session.userId, email: session.email } });
}

async function getData(request: Request, env: AccountEnv): Promise<Response> {
  const session = await requireSession(request, env);
  const res = await doStub(env.USER_DATA, session.userId).fetch('https://data/items');
  if (!res.ok) throw new AccountError(500, 'Could not load your saved data.');
  return json(await res.json());
}

async function putData(request: Request, env: AccountEnv): Promise<Response> {
  const session = await requireSession(request, env);
  const { items } = await readJsonBody(request, syncSchema, MAX_SYNC_CHARS, 'Invalid saved data.');
  const entries = Object.entries(items);
  if (entries.length > MAX_SYNC_ITEMS) throw new AccountError(413, 'Too many items in one save.');
  for (const [key, value] of entries) {
    if (value === null) continue;
    if (new TextEncoder().encode(value).length > MAX_VALUE_BYTES) {
      throw new AccountError(413, `"${key}" is too large to save. Remove some content and try again.`);
    }
    try {
      JSON.parse(value);
    } catch {
      throw new AccountError(400, 'Invalid saved data.');
    }
  }
  const res = await doStub(env.USER_DATA, session.userId).fetch('https://data/items', {
    method: 'PUT',
    body: JSON.stringify({ items }),
  });
  if (!res.ok) throw new AccountError(500, 'Could not save your data. Please try again.');
  return json({ ok: true, saved: entries.length });
}

/** Returns a Response for account routes, or null when the path is not an account route. */
export async function handleAccountRoute(
  request: Request,
  env: AccountEnv,
  url: URL,
  ip: string,
): Promise<Response | null> {
  const path = url.pathname;
  const method = request.method;
  const isAuthRoute = path.startsWith('/api/auth/');
  const isDataRoute = path === '/api/data';
  if (!isAuthRoute && !isDataRoute) return null;

  try {
    if (method !== 'GET') {
      const origin = request.headers.get('origin');
      const localhost = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
      if (origin && origin !== url.origin && !localhost) {
        return json({ error: 'Cross-origin requests are not allowed.' }, 403);
      }
    }
    if (isAuthRoute && method === 'POST' && path !== '/api/auth/logout' && env.AI_LIMITER) {
      const { success } = await env.AI_LIMITER.limit({ key: `auth:${ip}` });
      if (!success) return json({ error: 'Too many attempts. Please wait a minute and try again.' }, 429);
    }

    if (path === '/api/auth/register' && method === 'POST') return await register(request, env);
    if (path === '/api/auth/login' && method === 'POST') return await login(request, env);
    if (path === '/api/auth/logout' && method === 'POST') return await logout(request, env);
    if (path === '/api/auth/me' && method === 'GET') return await me(request, env);
    if (path === '/api/data' && method === 'GET') return await getData(request, env);
    if (path === '/api/data' && method === 'PUT') return await putData(request, env);
    return json({ error: 'Method not allowed.' }, 405);
  } catch (err) {
    if (err instanceof AccountError) return json({ error: err.message }, err.status);
    console.error('[account]', err);
    return json({ error: 'Something went wrong. Please try again.' }, 500);
  }
}
