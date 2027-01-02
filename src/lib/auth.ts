/** Sign-up, sign-in, and session calls. The session lives in an HttpOnly cookie set by the Worker. */

export interface SessionUser {
  id: string;
  email: string;
}

async function call<T>(path: string, method: 'GET' | 'POST', body?: unknown): Promise<{ status: number; data: T | null; error: string | null }> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error('Cannot reach the server. Check your internet connection and try again.');
  }
  const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  return {
    status: res.status,
    data: res.ok ? data : null,
    error: res.ok ? null : (data?.error ?? `Something went wrong (HTTP ${res.status}). Please try again.`),
  };
}

export async function fetchSession(): Promise<SessionUser | null> {
  const { data } = await call<{ user: SessionUser }>('/api/auth/me', 'GET');
  return data?.user ?? null;
}

export async function registerAccount(email: string, password: string): Promise<SessionUser> {
  const { data, error } = await call<{ user: SessionUser }>('/api/auth/register', 'POST', { email, password });
  if (!data) throw new Error(error ?? 'Could not create your account.');
  return data.user;
}

export async function signIn(email: string, password: string): Promise<SessionUser> {
  const { data, error } = await call<{ user: SessionUser }>('/api/auth/login', 'POST', { email, password });
  if (!data) throw new Error(error ?? 'Could not sign in.');
  return data.user;
}

export async function signOutRequest(): Promise<void> {
  await call<{ ok: boolean }>('/api/auth/logout', 'POST', {});
}
