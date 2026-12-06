import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, ne } from 'drizzle-orm';
import { clientDevices } from '../entities';
import type { Databases } from '../clients/database.client';
import { DATABASES } from '../injector/tokens/databases.token';
import { env } from '../constants';
import { INTERNAL_SIGNATURE_HEADER, internalSignature } from '../auth/internal-signature';
import { BadRequestError } from '../http/errors';
import { isExpoToken } from './expo';

/** What a client is told about, on their phone. Never what it says: that is read in the app, after signing in. */
export type PushSubject = { kind: 'message' | 'request'; id: string };
const MAX_DEVICES = 10;

/** Phones of clients, and handing notifications to the durable sender. */
@Injectable()
export class PushStore {
  constructor(@Inject(DATABASES) private readonly databases: Databases) { }

  private db(tenantId: string) { return this.databases.forTenant(tenantId); }
  private async hash(tenantId: string, token: string) { return (await this.databases.keys.sealer(tenantId)).fingerprint('push', token); }

  /** This phone, for this client (it may have been somebody else's before: one app, one person signed in). */
  async register(tenantId: string, clientId: string, input: { token?: unknown; platform?: unknown; appVersion?: unknown }) {
    if (!isExpoToken(input.token)) throw new BadRequestError('token must be a push token');
    if (!['ios', 'android', 'web'].includes(String(input.platform))) throw new BadRequestError('platform is ios, android or web');
    const values = { clientId, token: input.token, platform: input.platform as 'ios', appVersion: typeof input.appVersion === 'string' ? input.appVersion.slice(0, 32) : null, status: 'active' as const, lastSeenAt: new Date() };
    const tokenHash = await this.hash(tenantId, input.token);
    const [row] = await this.db(tenantId).insert(clientDevices).values({ ...values, tokenHash }).onConflictDoUpdate({ target: [clientDevices.tenantId, clientDevices.tokenHash], set: values }).returning();
    // A person has a few phones, not hundreds: the oldest make room.
    const all = await this.db(tenantId).select({ id: clientDevices.id }).from(clientDevices).where(eq(clientDevices.clientId, clientId)).orderBy(desc(clientDevices.lastSeenAt));
    for (const old of all.slice(MAX_DEVICES)) await this.db(tenantId).delete(clientDevices).where(eq(clientDevices.id, old.id));
    return { id: row.id, platform: row.platform, status: row.status };
  }

  /** Signed out, or notifications switched off, on this phone. */
  async forget(tenantId: string, clientId: string, token: unknown) {
    if (!isExpoToken(token)) throw new BadRequestError('token must be a push token');
    await this.db(tenantId).delete(clientDevices).where(and(eq(clientDevices.tokenHash, await this.hash(tenantId, token)), eq(clientDevices.clientId, clientId)));
  }

  active(tenantId: string, clientId: string) {
    return this.db(tenantId).select().from(clientDevices).where(and(eq(clientDevices.clientId, clientId), eq(clientDevices.status, 'active')));
  }

  /** The service says the app is gone from the phone. */
  async revoke(tenantId: string, deviceId: string) {
    await this.db(tenantId).update(clientDevices).set({ status: 'revoked' }).where(and(eq(clientDevices.id, deviceId), ne(clientDevices.status, 'revoked')));
  }

  /** Tell the client's phones (asynchronously, durably, once per subject). Without phones, nothing. */
  async announce(tenantId: string, clientId: string, subject: PushSubject) {
    const [device] = await this.db(tenantId).select({ id: clientDevices.id }).from(clientDevices).where(and(eq(clientDevices.clientId, clientId), eq(clientDevices.status, 'active'))).limit(1);
    if (!device) return;
    const response = await fetch(new URL('/push/deliver/send', env.RESTATE_ENDPOINT), {
      method: 'POST', headers: { 'Content-Type': 'application/json', [INTERNAL_SIGNATURE_HEADER]: internalSignature('push', tenantId, clientId, subject.id), 'idempotency-key': `push:${subject.kind}:${subject.id}` },
      body: JSON.stringify({ tenantId, clientId, subject }),
    });
    if (!response.ok) throw new Error(`The push notification could not be handed over: ${response.status}`);
  }
}

type Announcer = (tenantId: string, clientId: string, subject: PushSubject) => Promise<void>;
let announcer: Announcer | null = null;
/** Who tells phones (registered at startup). */
export const setAnnouncer = (run: Announcer | null) => { announcer = run; };
/** Tell a client's phones; what it is about is already stored, so a failure here only costs the buzz. */
export const announce: Announcer = async (tenantId, clientId, subject) => {
  await announcer?.(tenantId, clientId, subject).catch((error) => console.error('push notification', (error as Error).message));
};
