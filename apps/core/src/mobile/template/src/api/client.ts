import { config } from '../config';

/** The institution's API (the same one its web app uses). */
export interface Session {
  token: string;
  expiresAt: number;
  refreshToken?: string;
  user: { userId: string; email: string; name?: string; kind: string };
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly errors?: Array<{ field: string; message: string }>, readonly fields?: Record<string, string>) { super(message); }
}

type Tokens = { get(): Session | null; set(session: Session | null): void };
let tokens: Tokens = { get: () => null, set: () => undefined };
/** Where the session lives (src/api/session.tsx). */
export const setTokens = (t: Tokens) => { tokens = t; };

async function call<T>(method: string, path: string, body: unknown, token?: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${config.apiUrl}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Tenant': config.tenant, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError('No connection. Check your internet and try again.', 0);
  }
  const text = await response.text();
  let parsed: any;
  try { parsed = text ? JSON.parse(text) : undefined; } catch { parsed = undefined; }
  if (!response.ok) throw new ApiError(parsed?.error ?? `Something went wrong (${response.status})`, response.status, Array.isArray(parsed?.errors) ? parsed.errors : undefined, parsed?.fields);
  return parsed as T;
}

/** Calls before signing in. */
export const publicApi = {
  post: <T>(path: string, body: unknown) => call<T>('POST', path, body),
  get: <T>(path: string) => call<T>('GET', path, undefined),
};

let refreshing: Promise<Session | null> | null = null;
/** A new access token; a refused refresh ends the session, a lost connection does not. */
function refresh(): Promise<Session | null> {
  refreshing ??= (async () => {
    const current = tokens.get();
    try {
      if (!current?.refreshToken) return null;
      const next = await call<Session>('POST', '/auth/refresh', { refreshToken: current.refreshToken });
      tokens.set(next);
      return next;
    } catch (error) {
      if (error instanceof ApiError && error.status === 0) throw error;
      tokens.set(null);
      return null;
    } finally { refreshing = null; }
  })();
  return refreshing;
}

async function authorized<T>(method: string, path: string, body?: unknown): Promise<T> {
  let session = tokens.get();
  if (session && session.expiresAt - 30_000 < Date.now()) session = await refresh();
  if (!session) throw new ApiError('Please sign in again', 401);
  try {
    return await call<T>(method, path, body, session.token);
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401) throw error;
    const next = await refresh();
    if (!next) throw error;
    return call<T>(method, path, body, next.token);
  }
}

export const api = {
  get: <T>(path: string) => authorized<T>('GET', path),
  post: <T>(path: string, body: unknown = {}) => authorized<T>('POST', path, body),
  patch: <T>(path: string, body: unknown) => authorized<T>('PATCH', path, body),
  remove: <T>(path: string, body?: unknown) => authorized<T>('DELETE', path, body),
};

export const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'Something went wrong');
