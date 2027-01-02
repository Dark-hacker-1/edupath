/**
 * Keeps each learner's saved data in their account.
 *
 * The browser still reads and writes localStorage exactly as before (see db.ts). Every write is
 * also recorded here, then sent to /api/data in a short batch. On sign-in the account's data
 * replaces the local copy; if the account is empty, the local copy is uploaded instead.
 */

export const STORAGE_PREFIX = 'edupath_ws_v1_';

const VALID_KEY = /^[A-Za-z0-9_]{1,80}$/;
const FLUSH_DELAY_MS = 800;
const RETRY_DELAY_MS = 5000;
const BATCH_SIZE = 100;

type Items = Record<string, string | null>;

const pending = new Map<string, string | null>();
let enabled = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let inFlight: Promise<void> | null = null;
let onSessionExpired: (() => void) | null = null;
let listenersAttached = false;

export class SessionExpiredError extends Error {
  constructor() {
    super('Your session has ended. Please sign in again.');
  }
}

export function setSessionExpiredHandler(handler: (() => void) | null): void {
  onSessionExpired = handler;
}

function keyName(storageKey: string): string | null {
  if (!storageKey.startsWith(STORAGE_PREFIX)) return null;
  const name = storageKey.slice(STORAGE_PREFIX.length);
  return VALID_KEY.test(name) ? name : null;
}

/** Called by db.ts after every localStorage write or removal. */
export function trackLocalWrite(storageKey: string): void {
  const name = keyName(storageKey);
  if (!name) return;
  pending.set(name, localStorage.getItem(storageKey));
  if (enabled) scheduleFlush(FLUSH_DELAY_MS);
}

function readLocalItems(): Record<string, string> {
  const items: Record<string, string> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const storageKey = localStorage.key(i);
    if (!storageKey) continue;
    const name = keyName(storageKey);
    const value = localStorage.getItem(storageKey);
    if (name && value !== null) items[name] = value;
  }
  return items;
}

export function clearLocalData(): void {
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const storageKey = localStorage.key(i);
    if (storageKey?.startsWith(STORAGE_PREFIX)) keys.push(storageKey);
  }
  keys.forEach((k) => localStorage.removeItem(k));
}

async function putItems(items: Items, keepalive = false): Promise<void> {
  const res = await fetch('/api/data', {
    method: 'PUT',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    keepalive,
    body: JSON.stringify({ items }),
  });
  if (res.ok) return;
  if (res.status === 401) throw new SessionExpiredError();
  const data = (await res.json().catch(() => null)) as { error?: string } | null;
  const error = new Error(data?.error ?? `Saving failed (HTTP ${res.status}).`) as Error & { status?: number };
  error.status = res.status;
  throw error;
}

/** Sends a batch; if the server rejects it as too large, sends each item alone so one big item can't block the rest. */
async function sendBatch(entries: Array<[string, string | null]>, keepalive = false): Promise<void> {
  try {
    await putItems(Object.fromEntries(entries), keepalive);
  } catch (err) {
    if ((err as { status?: number }).status !== 413) throw err;
    if (entries.length === 1) {
      console.error(`[sync] "${entries[0][0]}" is too large to save to your account.`);
      return;
    }
    for (const entry of entries) await sendBatch([entry], keepalive);
  }
}

async function sendAll(entries: Array<[string, string | null]>, keepalive = false): Promise<void> {
  for (let i = 0; i < entries.length; i += BATCH_SIZE) {
    await sendBatch(entries.slice(i, i + BATCH_SIZE), keepalive);
  }
}

/** Sends every pending change now. Throws if the server is unreachable; pending changes are kept. */
export async function flushNow(keepalive = false): Promise<void> {
  if (timer) {
    clearTimeout(timer);
    timer = undefined;
  }
  if (inFlight) await inFlight.catch(() => undefined);
  if (!enabled || pending.size === 0) return;

  const entries = [...pending.entries()];
  pending.clear();
  inFlight = sendAll(entries, keepalive);
  try {
    await inFlight;
  } catch (err) {
    // Keep these changes, unless a newer write already replaced them.
    for (const [name, value] of entries) {
      if (!pending.has(name)) pending.set(name, value);
    }
    throw err;
  } finally {
    inFlight = null;
  }
}

function scheduleFlush(delay: number): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = undefined;
    flushNow().catch((err) => {
      if (err instanceof SessionExpiredError) {
        disableSync();
        onSessionExpired?.();
        return;
      }
      console.warn('[sync] Save failed, retrying.', err);
      scheduleFlush(RETRY_DELAY_MS);
    });
  }, delay);
}

export function enableSync(): void {
  enabled = true;
  if (!listenersAttached && typeof window !== 'undefined') {
    listenersAttached = true;
    window.addEventListener('pagehide', () => {
      flushNow(true).catch(() => undefined);
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flushNow(true).catch(() => undefined);
    });
  }
}

export function disableSync(): void {
  enabled = false;
  pending.clear();
  if (timer) {
    clearTimeout(timer);
    timer = undefined;
  }
}

/**
 * Loads the account's data into this browser. Returns 'restored' when the account had data,
 * 'seeded' when the account was empty and this browser's data was uploaded, or 'empty'.
 */
export async function syncFromAccount(): Promise<'restored' | 'seeded' | 'empty'> {
  pending.clear();
  const res = await fetch('/api/data', { credentials: 'same-origin' });
  if (res.status === 401) throw new SessionExpiredError();
  if (!res.ok) throw new Error('Could not load your saved data. Check your connection and try again.');
  const { items } = (await res.json()) as { items: Record<string, string> };

  if (Object.keys(items).length > 0) {
    clearLocalData();
    for (const [name, value] of Object.entries(items)) {
      try {
        localStorage.setItem(STORAGE_PREFIX + name, value);
      } catch {
        // Browser storage is full; this item stays on the server.
      }
    }
    return 'restored';
  }

  const local = readLocalItems();
  const entries = Object.entries(local) as Array<[string, string]>;
  if (entries.length === 0) return 'empty';
  await sendAll(entries);
  return 'seeded';
}
