# Encryption

Every institution's data is encrypted with **its own key before it leaves the API process**: Postgres, object storage,
Restate's journal, Redis and backups hold ciphertext. Row level security says who may read a row; the key says who can.

## Keys

```
AWS KMS key (one per institution, yearly rotation, FIPS endpoint)     never leaves KMS
  └─ data key, versions 1…n (AES-256), wrapped, in tenant_keys         opened in memory, 5 minutes
       └─ HKDF-SHA-256 per purpose: field:<table.column>, file, journal, signal, idempotency, index, fingerprint
```

- Wrapping is bound to the institution (KMS encryption context): a wrapped key moved to another institution does not open.
- `apps/core/src/crypto/key-ring.ts`: one lookup however many ask; a version another process made is fetched when met;
  a key service that does not answer for a while does not stop institutions whose keys are in memory, and never makes
  anything be written in clear.
- **Rotation**: *Settings → Security → Encryption* (or `POST /security/encryption/rotate`): new key material in KMS and a
  new data key; what was sealed opens with its version. `bun run encryption reseal` rewrites it.
- **Leaving**: deleting an institution schedules its KMS key for deletion (7 days): backups, replicas and journals can
  never be read again.
- Locally `fake-services/kms` speaks the KMS API (same SDK); losing `.data/fake-services/kms` loses the data, like the real one.

## What is sealed

`AES-256-GCM`, random nonce, bound to institution, key version, kind and column:
`enc:v1:<version>:<j|t>:<table.column>:<base64url(iv|tag|ciphertext)>`. A sealed value does not open in another column, row
owner or institution; an altered one is an error, never data.

| Where | How |
| --- | --- |
| Postgres columns | column types `sealedJson` / `sealedText` (`packages/lintelia/src/entities/sealed.ts`) mark values; the tenant-scoped driver (`clients/database.client.ts`) seals and opens them. Services see plain values. A value that is **not** sealed is refused when read. The list: `GET /security/encryption` |
| Decisions (DMN) | drafts, versions, submissions, reports, inputs, results, traces of every decision; on top, versions are checked against their checksum |
| Workflows | drafts and versions (the institution's logic), case data and results, tasks, titles, answers, parties, notices, events, messages, outbox |
| Files | both stores, bound to their path (`LEF1` header) |
| Restate | results of actions, promises and signals sealed by a serde (`crypto/journal.ts`); errors only say where |
| Redis | answers kept for `Idempotency-Key`; the rest holds hashes, counters and session ids |
| Audit trail | details sealed; the hash chain is over the plain text, so it survives re-sealing |
| Connectors | their own envelope encryption (`packages/connector-sdk/src/secrets.ts`) |
| Logs and errors | statement parameters are removed from database errors; API errors never show statements |

Not sealed, because SQL has to find or compare it: ids, statuses, dates, roles, workflow and model names, e-mails and
names of people (`users`), audit actions. They rely on volume encryption and RLS. Case titles and applicant names are
sealed and found through an index of keyed word hashes (`cases.search_index`): whole words and their beginnings, which
reveals equal words within one institution to whoever holds the database, and nothing else.

## Working with it

- A new column: `sealedJson<T>('table.column')`. It cannot be used in `where`, `order by`, `->>` or `||`; merge in a
  transaction with `for('update')` (see `client-apps/profiles.ts`).
- An existing database: `bun run encryption seal` (idempotent; the stack runs it), then `ENCRYPTION_ACCEPT_PLAIN=false`
  (the default). `bun run encryption status` says what is left.
- Cost: about 0.1 ms per 20 kB value; the decision scenarios run 10–15 % longer than without.

## Transport

`NODE_ENV=production` refuses to start unless every address is TLS (API, web, Postgres `sslmode`, Redis, Restate, scanner,
SMTP, push), Restate signs its calls, KMS is in a `us-*` region and test switches are off
(`apps/core/src/compliance/production.ts`). Answers carry HSTS, `no-store`, `nosniff`, and JSON cannot be framed.

## Limits

- The API process can read what it serves: an attacker inside it, or with its IAM role, can too. KMS logs every opening.
- A value can be put back to an older sealed value of the same column by someone who writes to the database (no row
  binding); decisions and the audit trail detect it by their hashes.
- Push notifications, e-mails and webhooks leave the platform: the first two say nothing; webhooks go to the
  institution's own systems over TLS.
