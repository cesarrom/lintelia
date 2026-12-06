import { pgTable, uuid, varchar, integer, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { tenantIdColumn } from '../rls';
import { tenantTable } from './_tenant-table';

/**
 * The data keys an institution's data is encrypted with, wrapped by its own key of the key management service
 * (docs/architecture/encryption.md). Only the API opens them, in memory. Versions are kept: what they sealed must open.
 */
export const tenantKeys = pgTable('tenant_keys', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: tenantIdColumn(),
  version: integer('version').notNull(),
  /** The wrapping key, in the key management service. */
  kmsKeyId: varchar('kms_key_id', { length: 2048 }).notNull(),
  wrapped: text('wrapped').notNull(),
  status: varchar('status', { length: 16 }).$type<'active' | 'retired'>().default('active').notNull(),
  createdBy: varchar('created_by', { length: 320 }),
  createdAt: timestamp('created_at', { mode: 'date', withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  ...tenantTable('tenant_keys', table),
  uniqueIndex('tenant_keys_version_idx').on(table.tenantId, table.version),
]);
