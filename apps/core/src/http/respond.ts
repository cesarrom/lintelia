import type { Context } from 'hono';
import { SealError } from '../crypto/seal';

/** Set a JSON response on the Hono context (controllers use `@Res() ctx: Context`). */
export const json = (ctx: Context, body: unknown, status = 200) => {
  ctx.res = new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
};

/** A statement that failed: its text (and what it was about) is nobody's business but the log's. */
const isDatabaseError = (error: unknown) => error instanceof Error && (error.name === 'PostgresError' || error.message.startsWith('Failed query:'));

/** What may be said about an error: never a statement nor its values. A sealed value that does not open says so. */
export function publicMessage(error: unknown, fallback: string): string {
  if (!(error instanceof Error) || !error.message) return fallback;
  if (!isDatabaseError(error)) return error.message;
  const cause = (error as { cause?: unknown }).cause;
  return cause instanceof SealError ? cause.message : fallback;
}

/** An error for the log, without the values of the statement that failed. */
export function loggable(error: unknown) {
  if (!isDatabaseError(error)) return error;
  const cause = ((error as { cause?: unknown }).cause ?? error) as Error & { code?: string; table_name?: string; constraint_name?: string };
  return { statement: (error as { query?: string }).query?.slice(0, 300), code: cause.code, message: cause.name === 'PostgresError' ? cause.message.replace(/"[^"]*"$/, '') : cause.message, table: cause.table_name, constraint: cause.constraint_name };
}

/** Map an error to a JSON response, honouring a numeric `status` on the error (AuthError, access errors...). */
export const jsonError = (ctx: Context, error: unknown, fallbackMessage: string, fallbackStatus = 500) => {
  const status = typeof (error as any)?.status === 'number' ? (error as any).status : fallbackStatus;
  const message = publicMessage(error, fallbackMessage);
  if (status >= 500) console.error(fallbackMessage, loggable(error));
  const errors = (error as any)?.errors;
  const fields = (error as { fields?: Record<string, string> }).fields;
  json(ctx, { error: message, ...(Array.isArray(errors) && errors.length ? { errors } : {}), ...(fields && typeof fields === 'object' ? { fields } : {}) }, status);
};

/** Run a controller action and answer with its JSON result, or with the mapped error. */
export const handle = async (ctx: Context, action: () => Promise<unknown> | unknown, fallbackMessage = 'Request failed', status = 200) => {
  try {
    json(ctx, await action(), status);
  } catch (error) {
    jsonError(ctx, error, fallbackMessage);
  }
};

/** Best-effort client address (behind the dev proxy / a load balancer). */
export const clientIp = (headers: Headers) =>
  headers.get('x-forwarded-for')?.split(',')[0]?.trim() || headers.get('x-real-ip') || 'local';

/**
 * Answer an access change (docs/plans/15 §14): what the route always answered when it applied at once, or `202` with
 * the change when it waits for a second approver or its effective date.
 */
export const respondToChange = async <R>(
  ctx: Context,
  action: () => Promise<{ status: string; change: unknown; result?: R } | null>,
  present: (result: R) => unknown | Promise<unknown>,
  fallbackMessage = 'Request failed',
  appliedStatus = 200,
) => {
  try {
    const outcome = await action();
    if (!outcome) return json(ctx, { error: 'Not found' }, 404);
    if (outcome.status === 'applied') return json(ctx, await present(outcome.result as R), appliedStatus);
    json(ctx, { pending: true, status: outcome.status, change: outcome.change }, 202);
  } catch (error) {
    jsonError(ctx, error, fallbackMessage);
  }
};
