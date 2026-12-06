import {
  CreateAliasCommand, CreateKeyCommand, DecryptCommand, DescribeKeyCommand, EnableKeyRotationCommand, GenerateDataKeyCommand, KMSClient, RotateKeyOnDemandCommand, ScheduleKeyDeletionCommand,
} from '@aws-sdk/client-kms';
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { env } from '../constants';

/**
 * Where the keys that wrap institutions' data keys live: a key management service with hardware security modules. The
 * wrapping keys never leave it. Locally the fake of `fake-services/kms`, with the same SDK.
 */
export interface KeyManagement {
  readonly name: string;
  /** A new wrapping key for one institution. */
  createKey(description: string, tags: Record<string, string>): Promise<string>;
  generateDataKey(keyId: string, context: Record<string, string>): Promise<{ plaintext: Buffer; wrapped: string }>;
  unwrap(keyId: string, wrapped: string, context: Record<string, string>): Promise<Buffer>;
  /** New key material for the wrapping key (older data keys keep opening). */
  rotate(keyId: string): Promise<void>;
  describe(keyId: string): Promise<{ arn: string; state: string }>;
  /** After this many days nothing wrapped by it can ever be opened again. */
  scheduleDeletion(keyId: string, days: number): Promise<Date | null>;
}

export class AwsKms implements KeyManagement {
  readonly name = 'aws-kms';
  private readonly client: KMSClient;

  constructor(options: { region: string; endpoint?: string; accessKeyId?: string; secretAccessKey?: string }) {
    this.client = new KMSClient({
      region: options.region, ...(options.endpoint ? { endpoint: options.endpoint } : {}),
      // FIPS 140 validated endpoints of KMS, unless talking to another endpoint.
      ...(options.endpoint ? {} : { useFipsEndpoint: true }),
      ...(options.accessKeyId && options.secretAccessKey ? { credentials: { accessKeyId: options.accessKeyId, secretAccessKey: options.secretAccessKey } } : {}),
      maxAttempts: 4,
    });
  }

  async createKey(description: string, tags: Record<string, string>) {
    const { KeyMetadata } = await this.client.send(new CreateKeyCommand({ Description: description, Tags: Object.entries(tags).map(([TagKey, TagValue]) => ({ TagKey, TagValue })) }));
    const id = KeyMetadata!.KeyId!;
    await this.client.send(new EnableKeyRotationCommand({ KeyId: id }));
    if (tags.tenant) await this.client.send(new CreateAliasCommand({ AliasName: `alias/lintelia/tenant/${tags.tenant}/${id.slice(0, 8)}`, TargetKeyId: id })).catch(() => undefined);
    return id;
  }

  async generateDataKey(keyId: string, context: Record<string, string>) {
    const out = await this.client.send(new GenerateDataKeyCommand({ KeyId: keyId, KeySpec: 'AES_256', EncryptionContext: context }));
    return { plaintext: Buffer.from(out.Plaintext!), wrapped: Buffer.from(out.CiphertextBlob!).toString('base64') };
  }

  async unwrap(keyId: string, wrapped: string, context: Record<string, string>) {
    const out = await this.client.send(new DecryptCommand({ KeyId: keyId, CiphertextBlob: Buffer.from(wrapped, 'base64'), EncryptionContext: context }));
    return Buffer.from(out.Plaintext!);
  }

  async rotate(keyId: string) { await this.client.send(new RotateKeyOnDemandCommand({ KeyId: keyId })); }

  async describe(keyId: string) {
    const { KeyMetadata } = await this.client.send(new DescribeKeyCommand({ KeyId: keyId }));
    return { arn: KeyMetadata!.Arn!, state: KeyMetadata!.KeyState! };
  }

  async scheduleDeletion(keyId: string, days: number) {
    const out = await this.client.send(new ScheduleKeyDeletionCommand({ KeyId: keyId, PendingWindowInDays: days }));
    return out.DeletionDate ?? null;
  }
}

/** Keys in memory: unit tests only. */
export class MemoryKms implements KeyManagement {
  readonly name = 'memory';
  private readonly keys = new Map<string, Buffer>();
  /** Calls so far: tests look at how often the service is asked. */
  readonly calls = { generate: 0, unwrap: 0 };
  down = false;
  private key(id: string) { if (this.down) throw new Error('KMS is unavailable'); const key = this.keys.get(id); if (!key) throw new Error(`No key ${id}`); return key; }
  async createKey() { const id = randomUUID(); this.keys.set(id, randomBytes(32)); return id; }
  async generateDataKey(keyId: string, context: Record<string, string>) {
    this.calls.generate += 1;
    const plaintext = randomBytes(32);
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key(keyId), iv);
    cipher.setAAD(Buffer.from(JSON.stringify(context)));
    const data = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    return { plaintext, wrapped: Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64') };
  }
  async unwrap(keyId: string, wrapped: string, context: Record<string, string>) {
    this.calls.unwrap += 1;
    const blob = Buffer.from(wrapped, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', this.key(keyId), blob.subarray(0, 12));
    decipher.setAAD(Buffer.from(JSON.stringify(context)));
    decipher.setAuthTag(blob.subarray(12, 28));
    return Buffer.concat([decipher.update(blob.subarray(28)), decipher.final()]);
  }
  async rotate() { /* nothing to do */ }
  async describe(keyId: string) { return { arn: `memory:${keyId}`, state: this.keys.has(keyId) ? 'Enabled' : 'PendingDeletion' }; }
  async scheduleDeletion(keyId: string) { this.keys.delete(keyId); return new Date(); }
}

export const kmsFromEnv = (): KeyManagement => new AwsKms({ region: env.AWS_REGION, endpoint: env.KMS_ENDPOINT || undefined, ...(env.KMS_ENDPOINT ? { accessKeyId: 'local', secretAccessKey: 'local' } : {}) });
