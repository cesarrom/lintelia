import { existsSync } from 'node:fs';
import type { AppEnvironment } from '../constants';

/**
 * What a deployment that holds customer information may not run without (16 CFR 314.4(c): encryption in transit and at
 * rest, access controls; docs/compliance/us-florida.md). The API refuses to start in production otherwise.
 */
export function productionProblems(env: AppEnvironment, processEnv: Record<string, string | undefined> = process.env): string[] {
  const problems: string[] = [];
  const need = (ok: boolean, message: string) => { if (!ok) problems.push(message); };
  const https = (url: string) => url.startsWith('https://');
  const tls = (url: string) => { try { return ['require', 'verify-ca', 'verify-full'].includes(new URL(url).searchParams.get('sslmode') ?? ''); } catch { return false; } };

  need(https(env.HOST), 'HOST must be an https:// address');
  need(https(env.WEB_URL), 'WEB_URL must be an https:// address');
  need(tls(env.DATABASE_URL), 'DATABASE_URL must ask for TLS (sslmode=verify-full)');
  need(tls(env.DATABASE_PLATFORM_URL), 'DATABASE_PLATFORM_URL must ask for TLS (sslmode=verify-full)');
  need(env.REDIS_URL.startsWith('rediss://'), 'REDIS_URL must be a rediss:// address (TLS)');
  need(https(env.RESTATE_ENDPOINT) && https(env.RESTATE_ADMIN_ENDPOINT), 'RESTATE_ENDPOINT and RESTATE_ADMIN_ENDPOINT must be https:// addresses');
  need(env.RESTATE_IDENTITY_KEYS.length > 0, 'RESTATE_IDENTITY_KEYS must be set: only Restate may invoke the engine');
  need(https(env.SCANNER_URL) && https(env.SANITIZER_URL), 'SCANNER_URL and SANITIZER_URL must be https:// addresses: documents go through them');
  need(!env.KMS_ENDPOINT || https(env.KMS_ENDPOINT), 'KMS_ENDPOINT must be empty (AWS) or an https:// address');
  need(/^us-/.test(env.AWS_REGION), 'AWS_REGION must be in the United States: customer information and its keys stay there');
  need(!env.ENCRYPTION_ACCEPT_PLAIN, 'ENCRYPTION_ACCEPT_PLAIN must be false once the data is sealed (bun run encryption seal)');
  need(!!processEnv.DATA_ENCRYPTION_KEY, 'DATA_ENCRYPTION_KEY must be set');
  need(env.AUTH_JWT_SECRET.length >= 32, 'AUTH_JWT_SECRET must have at least 32 characters');
  need(env.EMAIL_PROVIDER === 'smtp' && env.SMTP_SECURE, 'EMAIL_PROVIDER must be smtp with SMTP_SECURE=true');
  need(!env.WEBHOOK_ALLOW_PRIVATE_URLS, 'WEBHOOK_ALLOW_PRIVATE_URLS must be false');
  need(!env.FAULT_DIR || !existsSync(env.FAULT_DIR), 'FAULT_DIR is for tests');
  need(https(env.PUSH_URL), 'PUSH_URL must be an https:// address');
  return problems;
}

export function assertProduction(env: AppEnvironment) {
  if (env.NODE_ENV !== 'production') return;
  const problems = productionProblems(env);
  if (!problems.length) return;
  throw new Error(`This configuration may not hold customer information:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
}
