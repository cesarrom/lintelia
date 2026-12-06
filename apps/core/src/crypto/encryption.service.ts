import { Inject, Injectable, Scope } from '@nestjs/common';
import type { Tenant, User } from '@repo/lintelia/schemas';
import type { Databases } from '../clients/database.client';
import { DATABASES } from '../injector/tokens/databases.token';
import { TENANT } from '../injector/tokens/tenant.token';
import { USER } from '../injector/tokens/user.token';
import { AuditWriter } from '../services/audit.writer';
import { env } from '../constants';
import { sealedColumns } from './inventory';

/** How an institution's data is encrypted, for the people who answer for it (docs/architecture/encryption.md). */
@Injectable({ scope: Scope.REQUEST })
export class EncryptionService {
  constructor(
    @Inject(DATABASES) private readonly databases: Databases,
    @Inject(TENANT) private readonly tenant: Tenant,
    @Inject(USER) private readonly user: User,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
  ) { }

  async status() {
    const versions = await this.databases.keys.versions(this.tenant.id);
    const active = versions.findLast((v) => v.status === 'active')!;
    const wrapping = await this.databases.keys.kms.describe(active.kmsKeyId).catch((error) => ({ arn: active.kmsKeyId, state: `Not available: ${(error as Error).name}` }));
    const tables = new Map<string, string[]>();
    for (const c of sealedColumns()) tables.set(c.table, [...(tables.get(c.table) ?? []), c.column]);
    return {
      algorithm: 'AES-256-GCM', keyManagement: this.databases.keys.kms.name, region: env.AWS_REGION, wrappingKey: wrapping,
      activeVersion: active.version, versions: versions.map(({ version, status, createdAt, createdBy }) => ({ version, status, createdAt, createdBy })),
      sealed: [...tables].map(([table, columns]) => ({ table, columns })), files: true, journals: true,
    };
  }

  /** What is written from now on uses a new key; what was written before still opens with its own. */
  async rotate() {
    const version = await this.databases.keys.rotate(this.tenant.id, this.user.email);
    await this.audit.record(this.tenant.id, { type: this.user.kind, id: this.user.userId, email: this.user.email }, 'encryption.key_rotated', { type: 'tenant', id: this.tenant.id }, { version });
    return this.status();
  }
}
