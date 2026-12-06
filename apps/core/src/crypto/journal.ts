import * as restate from '@restatedev/restate-sdk/fetch';
import type { KeyRing, TenantSealer } from './key-ring';
import { isSealed, UnknownKeyVersion } from './seal';

/**
 * What a durable execution hands to Restate — results of its actions, answers it waits for — sealed with the
 * institution's key: the journal holds nothing readable (docs/architecture/encryption.md §Durable executions).
 */
const WHAT = 'journal';
/** Answers and results the API hands over, sealed before they go through the ingress. */
export const SIGNAL = 'signal';

export interface Serde<T> { contentType?: string; serialize(value: T): Uint8Array; deserialize(data: Uint8Array): T }

export function sealedSerde<T>(keys: KeyRing, sealer: TenantSealer): Serde<T> {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  return {
    contentType: 'text/plain',
    serialize(value) {
      if (value === undefined) return new Uint8Array(0);
      return encoder.encode(sealer.seal('j', WHAT, JSON.stringify(value)));
    },
    deserialize(data) {
      if (!data.length) return undefined as T;
      const text = decoder.decode(data);
      // Of an execution that began before journals were sealed.
      if (!isSealed(text)) return JSON.parse(text) as T;
      try {
        const opened = sealer.open(text);
        if (opened.what !== WHAT && opened.what !== SIGNAL) throw new Error('Not a journal entry');
        return JSON.parse(opened.text) as T;
      } catch (error) {
        // Sealed by a process that knows a newer key: fetch it and run this again.
        if (error instanceof UnknownKeyVersion) void keys.refresh(sealer.tenantId).catch(() => undefined);
        throw error;
      }
    },
  };
}

/**
 * Hands a sealed answer on as it is. (Sealing it again would not do: Restate checks that an execution that runs again
 * resolves a promise with the very bytes it did before.)
 */
export const passOn: Serde<any> = {
  contentType: 'text/plain',
  serialize: (value) => new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value)),
  deserialize: () => undefined,
};

/** The context of a durable execution with everything it writes down sealed. */
export function sealedContext(ctx: restate.WorkflowContext, serde: Serde<any>): restate.WorkflowContext {
  return new Proxy(ctx, {
    get(target, prop) {
      if (prop === 'run') {
        return (...args: unknown[]) => {
          const named = typeof args[0] !== 'function';
          const options = (args[named ? 2 : 1] ?? {}) as Record<string, unknown>;
          const rest = named ? [args[0], args[1]] : [args[0]];
          // Without a name, options are not an argument of `run`: every action of the engine has one.
          return named ? (target.run as (...a: unknown[]) => unknown)(...rest, { serde, ...options }) : (target.run as (...a: unknown[]) => unknown)('action', rest[0], { serde });
        };
      }
      if (prop === 'promise') return (name: string) => target.promise(name, serde as never);
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}
