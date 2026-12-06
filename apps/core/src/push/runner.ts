import * as restate from '@restatedev/restate-sdk/fetch';
import type { Tenant } from '@repo/lintelia/schemas';
import { env } from '../constants';
import { INTERNAL_SIGNATURE_HEADER, verifyInternalSignature } from '../auth/internal-signature';
import { expoPush } from './expo';
import type { PushStore, PushSubject } from './store';

/** What a locked phone shows: that there is something, from whom; never what (16 CFR 314; docs/compliance/us-florida.md). */
const WORDS: Record<PushSubject['kind'], string> = { message: 'You have a new message.', request: 'There is something for you to do.' };

/**
 * Push notifications, a Restate service: sent once per subject however often it runs, receipts asked for later, phones
 * without the app any more forgotten. The journal holds ids only.
 */
export function createPushRunner({ store, loadTenant }: { store: PushStore; loadTenant(tenantId: string): Promise<Tenant | null> }) {
  return restate.service({
    name: 'push',
    handlers: {
      deliver: async (ctx: restate.Context, input: { tenantId: string; clientId: string; subject: PushSubject }) => {
        const { tenantId, clientId, subject } = input;
        if (!verifyInternalSignature(ctx.request().headers.get(INTERNAL_SIGNATURE_HEADER), 'push', tenantId, clientId, subject.id)) throw new restate.TerminalError('Forbidden', { errorCode: 403 });
        const tickets = await ctx.run('send', async () => {
          const [tenant, devices] = await Promise.all([loadTenant(tenantId), store.active(tenantId, clientId)]);
          if (!tenant || !devices.length) return [];
          const sent = await expoPush.send(devices.map((d) => ({ to: d.token, title: tenant.name, body: WORDS[subject.kind], data: { kind: subject.kind, id: subject.id }, sound: 'default' as const, channelId: 'default' })));
          const out: Array<{ device: string; ticket: string }> = [];
          for (const [i, ticket] of sent.entries()) {
            if (ticket.status === 'ok') out.push({ device: devices[i].id, ticket: ticket.id });
            else if (ticket.details?.error === 'DeviceNotRegistered') await store.revoke(tenantId, devices[i].id);
          }
          return out;
        }, { maxRetryAttempts: 8 });
        if (!tickets.length) return { sent: 0 };
        await ctx.sleep(env.PUSH_RECEIPT_SECONDS * 1000);
        const gone = await ctx.run('receipts', async () => {
          const receipts = await expoPush.receipts(tickets.map((t) => t.ticket));
          const lost = tickets.filter((t) => { const r = receipts[t.ticket]; return r?.status === 'error' && r.details?.error === 'DeviceNotRegistered'; });
          for (const t of lost) await store.revoke(tenantId, t.device);
          return lost.length;
        }, { maxRetryAttempts: 8 });
        return { sent: tickets.length, gone };
      },
    },
  });
}
