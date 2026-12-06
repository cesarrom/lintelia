import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { createFakeService, devPort, jsonState } from '@repo/fake-kit';

/**
 * AWS Key Management Service, as far as the platform uses it: the JSON 1.1 API of KMS (`X-Amz-Target:
 * TrentService.<Action>`), so the AWS SDK runs unchanged against it. Key material lives in `.data/fake-services/kms`:
 * it survives restarts and control resets (losing it loses every tenant's data, like the real thing), not `stack:reset`.
 *
 * Ciphertexts are bound to their key and encryption context: decrypting with another context is an error, as in KMS.
 * `POST /__control/outage { on }` makes every call fail; `GET /__control/keys` lists the keys (never the material).
 */
interface Key {
  id: string; description: string; tags: Record<string, string>; createdAt: number; enabled: boolean; rotation: boolean; deletionDate: number | null;
  /** Key material, newest last: rotation adds one, older ciphertexts keep decrypting. */
  material: string[];
}
interface State { keys: Record<string, Key>; aliases: Record<string, string> }

const ACCOUNT = '111122223333';
const REGION = process.env.AWS_REGION ?? 'us-east-1';
const service = createFakeService({ name: 'kms', port: devPort('kms', 9413), recordPaths: (p) => p === '/' });
const state = jsonState<State>('kms', 'keys.json', { keys: {}, aliases: {} });
let outage = false;
service.onReset(() => { outage = false; });
const save = () => state.set(state.get());
const arn = (id: string) => `arn:aws:kms:${REGION}:${ACCOUNT}:key/${id}`;

class KmsError extends Error { constructor(readonly type: string, message: string) { super(message); } }

function find(ref: string | undefined): Key {
  const { keys, aliases } = state.get();
  const id = String(ref ?? '').startsWith('alias/') ? aliases[ref!] : String(ref ?? '').replace(/^arn:aws:kms:[^/]*\/?key\//, '').split('/').pop()!;
  const key = keys[id ?? ''];
  if (!key) throw new KmsError('NotFoundException', `Key '${ref}' does not exist`);
  return key;
}
function usable(ref: string | undefined): Key {
  const key = find(ref);
  if (key.deletionDate) throw new KmsError('KMSInvalidStateException', `${arn(key.id)} is pending deletion.`);
  if (!key.enabled) throw new KmsError('DisabledException', `${arn(key.id)} is disabled.`);
  return key;
}
const contextOf = (context: Record<string, string> | undefined) => JSON.stringify(Object.entries(context ?? {}).sort(([a], [b]) => (a < b ? -1 : 1)));

/** version(1) | key id length(1) | key id | material(2) | iv(12) | tag(16) | data */
function encrypt(key: Key, plaintext: Buffer, context?: Record<string, string>): Buffer {
  const iv = randomBytes(12);
  const n = key.material.length - 1;
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(key.material[n], 'base64'), iv);
  cipher.setAAD(Buffer.from(contextOf(context)));
  const data = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const id = Buffer.from(key.id);
  return Buffer.concat([Buffer.from([1, id.length]), id, Buffer.from([n >> 8, n & 255]), iv, cipher.getAuthTag(), data]);
}
function decrypt(blob: Buffer, context?: Record<string, string>, expected?: string): { key: Key; plaintext: Buffer } {
  try {
    const length = blob[1];
    const id = blob.subarray(2, 2 + length).toString();
    const key = usable(id);
    if (expected && find(expected).id !== key.id) throw new KmsError('IncorrectKeyException', 'The key ID in the request does not identify a CMK that can perform this operation.');
    let at = 2 + length;
    const n = (blob[at] << 8) + blob[at + 1]; at += 2;
    const decipher = createDecipheriv('aes-256-gcm', Buffer.from(key.material[n], 'base64'), blob.subarray(at, at + 12));
    decipher.setAAD(Buffer.from(contextOf(context)));
    decipher.setAuthTag(blob.subarray(at + 12, at + 28));
    return { key, plaintext: Buffer.concat([decipher.update(blob.subarray(at + 28)), decipher.final()]) };
  } catch (error) {
    if (error instanceof KmsError) throw error;
    throw new KmsError('InvalidCiphertextException', '');
  }
}
const metadata = (key: Key) => ({
  AWSAccountId: ACCOUNT, KeyId: key.id, Arn: arn(key.id), CreationDate: key.createdAt, Enabled: key.enabled && !key.deletionDate, Description: key.description, KeyUsage: 'ENCRYPT_DECRYPT',
  KeyState: key.deletionDate ? 'PendingDeletion' : key.enabled ? 'Enabled' : 'Disabled', Origin: 'AWS_KMS', KeyManager: 'CUSTOMER', CustomerMasterKeySpec: 'SYMMETRIC_DEFAULT', KeySpec: 'SYMMETRIC_DEFAULT',
  EncryptionAlgorithms: ['SYMMETRIC_DEFAULT'], MultiRegion: false, ...(key.deletionDate ? { DeletionDate: key.deletionDate } : {}),
});

const actions: Record<string, (b: any) => unknown> = {
  CreateKey(b) {
    const key: Key = {
      id: randomUUID(), description: b.Description ?? '', tags: Object.fromEntries((b.Tags ?? []).map((t: any) => [t.TagKey, t.TagValue])), createdAt: Date.now() / 1000,
      enabled: true, rotation: false, deletionDate: null, material: [randomBytes(32).toString('base64')],
    };
    state.get().keys[key.id] = key;
    save();
    return { KeyMetadata: metadata(key) };
  },
  CreateAlias(b) {
    if (state.get().aliases[b.AliasName]) throw new KmsError('AlreadyExistsException', `An alias with the name ${b.AliasName} already exists`);
    state.get().aliases[b.AliasName] = find(b.TargetKeyId).id;
    save();
    return {};
  },
  DescribeKey: (b) => ({ KeyMetadata: metadata(find(b.KeyId)) }),
  GenerateDataKey(b) {
    const key = usable(b.KeyId);
    const plaintext = randomBytes(b.NumberOfBytes ?? (b.KeySpec === 'AES_128' ? 16 : 32));
    return { KeyId: arn(key.id), Plaintext: plaintext.toString('base64'), CiphertextBlob: encrypt(key, plaintext, b.EncryptionContext).toString('base64') };
  },
  Encrypt(b) {
    const key = usable(b.KeyId);
    return { KeyId: arn(key.id), CiphertextBlob: encrypt(key, Buffer.from(b.Plaintext, 'base64'), b.EncryptionContext).toString('base64'), EncryptionAlgorithm: 'SYMMETRIC_DEFAULT' };
  },
  Decrypt(b) {
    const { key, plaintext } = decrypt(Buffer.from(b.CiphertextBlob, 'base64'), b.EncryptionContext, b.KeyId);
    return { KeyId: arn(key.id), Plaintext: plaintext.toString('base64'), EncryptionAlgorithm: 'SYMMETRIC_DEFAULT' };
  },
  EnableKeyRotation(b) { usable(b.KeyId).rotation = true; save(); return {}; },
  GetKeyRotationStatus: (b) => ({ KeyId: arn(find(b.KeyId).id), KeyRotationEnabled: find(b.KeyId).rotation }),
  RotateKeyOnDemand(b) { const key = usable(b.KeyId); key.material.push(randomBytes(32).toString('base64')); save(); return { KeyId: arn(key.id) }; },
  DisableKey(b) { find(b.KeyId).enabled = false; save(); return {}; },
  EnableKey(b) {
    const key = find(b.KeyId);
    if (key.deletionDate) throw new KmsError('KMSInvalidStateException', `${arn(key.id)} is pending deletion.`);
    key.enabled = true;
    save();
    return {};
  },
  ScheduleKeyDeletion(b) {
    const key = find(b.KeyId);
    const days = b.PendingWindowInDays ?? 30;
    if (days < 7 || days > 30) throw new KmsError('ValidationException', 'PendingWindowInDays must be between 7 and 30');
    key.deletionDate = Date.now() / 1000 + days * 86_400;
    key.enabled = false;
    save();
    return { KeyId: arn(key.id), DeletionDate: key.deletionDate, KeyState: 'PendingDeletion', PendingWindowInDays: days };
  },
  CancelKeyDeletion(b) { const key = find(b.KeyId); key.deletionDate = null; save(); return { KeyId: arn(key.id) }; },
};

service.app.post('/', async (c) => {
  const fail = (type: string, message: string, status: 400 | 500 = 400) => c.body(JSON.stringify({ __type: type, message }), status, { 'Content-Type': 'application/x-amz-json-1.1', 'x-amzn-errortype': type });
  if (outage) return fail('KMSInternalException', 'The service is unavailable', 500);
  if (!/^AWS4-HMAC-SHA256 Credential=/.test(c.req.header('authorization') ?? '')) return fail('MissingAuthenticationTokenException', 'Request is missing Authentication Token');
  const action = (c.req.header('x-amz-target') ?? '').replace(/^TrentService\./, '');
  const run = actions[action];
  if (!run) return fail('UnknownOperationException', action);
  try {
    return c.body(JSON.stringify(run(await c.req.json())), 200, { 'Content-Type': 'application/x-amz-json-1.1' });
  } catch (error) {
    if (error instanceof KmsError) return fail(error.type, error.message);
    throw error;
  }
});

service.app.post('/__control/outage', async (c) => { outage = !!(await c.req.json<{ on?: boolean }>()).on; return c.json({ outage }); });
service.app.get('/__control/keys', (c) => c.json(Object.values(state.get().keys).map(({ material, ...k }) => ({ ...k, generations: material.length }))));

service.start();
