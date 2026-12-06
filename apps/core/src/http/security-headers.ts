import type { MiddlewareHandler } from 'hono';
import { env } from '../constants';

/** Headers of every answer: nothing is cached, sniffed, framed or sent on as a referrer; browsers stay on HTTPS. */
export function securityHeaders(): MiddlewareHandler {
  const hsts = env.HOST.startsWith('https://');
  return async (c, next) => {
    await next();
    const headers = c.res.headers;
    const set = (name: string, value: string) => { if (!headers.has(name)) headers.set(name, value); };
    set('X-Content-Type-Options', 'nosniff');
    set('Referrer-Policy', 'no-referrer');
    set('Cache-Control', 'no-store');
    if (hsts) set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
    // Data is never a page: nothing in it runs, and nobody frames it.
    if (/^application\/(json|problem\+json)/.test(headers.get('content-type') ?? '')) { set('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'"); set('X-Frame-Options', 'DENY'); }
  };
}
