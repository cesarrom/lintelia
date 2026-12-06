import { sealedJson, sealedText } from '../sealed';
import { sql } from 'drizzle-orm';
import { pgTable, uuid, varchar, text, integer, jsonb, timestamp, foreignKey, uniqueIndex, index } from 'drizzle-orm/pg-core';
import { tenantIdColumn } from '../rls';
import { tenantTable } from './_tenant-table';
import { cases } from './case.entity';

/**
 * Decision models (docs/plans/18): DMN models an institution edits (`draft`) and publishes. Workflows refer to them by
 * `key`, which never changes.
 */
export const decisionModels = pgTable('decision_models', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: tenantIdColumn(),
  key: varchar('key', { length: 96 }).notNull(),
  name: varchar('name', { length: 200 }).notNull(),
  description: sealedText('decision_models.description'),
  /** The model being edited (`DecisionModel` of @repo/dmn). */
  draft: sealedJson<Record<string, unknown>>('decision_models.draft').notNull(),
  createdBy: varchar('created_by', { length: 320 }),
  updatedBy: varchar('updated_by', { length: 320 }),
  /** Who edited the draft since the last version: none of them may approve it. */
  draftAuthors: text('draft_authors').array().default(sql`'{}'::text[]`).notNull(),
  createdAt: timestamp('created_at', { mode: 'date', withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { mode: 'date', withTimezone: true }).defaultNow().notNull().$onUpdate(() => new Date()),
}, (table) => [
  ...tenantTable('decision_models', table),
  uniqueIndex('decision_models_key_idx').on(table.tenantId, table.key),
]);

/**
 * Published versions: immutable (the application may only change `status`; see the grants of migration 0027). The
 * checksum is that of the model's canonical JSON and is verified every time a version is loaded to decide something.
 */
export const decisionVersions = pgTable('decision_versions', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: tenantIdColumn(),
  modelId: uuid('model_id').notNull(),
  version: integer('version').notNull(),
  model: sealedJson<Record<string, unknown>>('decision_versions.model').notNull(),
  checksum: varchar('checksum', { length: 64 }).notNull(),
  /** Version of the decision semantics it was checked with (`ENGINE_VERSION` of @repo/dmn). */
  engineVersion: varchar('engine_version', { length: 16 }).notNull(),
  status: varchar('status', { length: 16 }).$type<'active' | 'retired'>().default('active').notNull(),
  /** What the checks found when it was published: warnings accepted, tables analysed, examples passed. */
  report: sealedJson<Record<string, unknown>>('decision_versions.report').default(sql`'{}'::jsonb`).notNull(),
  note: sealedText('decision_versions.note'),
  publishedBy: varchar('published_by', { length: 320 }).notNull(),
  /** The second person, and what they approved. Versions of before (migration 0028) have neither. */
  approvedBy: varchar('approved_by', { length: 320 }),
  reviewId: uuid('review_id'),
  publishedAt: timestamp('published_at', { mode: 'date', withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  ...tenantTable('decision_versions', table),
  uniqueIndex('decision_versions_version_idx').on(table.tenantId, table.modelId, table.version),
  foreignKey({ name: 'decision_versions_model_fk', columns: [table.tenantId, table.modelId], foreignColumns: [decisionModels.tenantId, decisionModels.id] }).onDelete('cascade'),
]);

/**
 * Publishing a decision takes two people (docs/plans/18 §9): one submits the draft, another approves exactly what was
 * submitted. A version can only be inserted for an approved review with its checksum (trigger of migration 0028).
 */
export const decisionReviews = pgTable('decision_reviews', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: tenantIdColumn(),
  modelId: uuid('model_id').notNull(),
  /** What was submitted, as it will be published. */
  model: sealedJson<Record<string, unknown>>('decision_reviews.model').notNull(),
  checksum: varchar('checksum', { length: 64 }).notNull(),
  report: sealedJson<Record<string, unknown>>('decision_reviews.report').default(sql`'{}'::jsonb`).notNull(),
  note: sealedText('decision_reviews.note'),
  /** The version it replaces. */
  baseVersion: integer('base_version'),
  status: varchar('status', { length: 16 }).$type<'pending' | 'approved' | 'rejected' | 'withdrawn' | 'expired'>().default('pending').notNull(),
  submittedById: uuid('submitted_by_id'),
  submittedBy: varchar('submitted_by', { length: 320 }).notNull(),
  /** Who edited it: they may not approve it either. */
  authors: text('authors').array().default(sql`'{}'::text[]`).notNull(),
  decidedById: uuid('decided_by_id'),
  decidedBy: varchar('decided_by', { length: 320 }),
  decidedAt: timestamp('decided_at', { mode: 'date', withTimezone: true }),
  decisionReason: sealedText('decision_reviews.decision_reason'),
  expiresAt: timestamp('expires_at', { mode: 'date', withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { mode: 'date', withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  ...tenantTable('decision_reviews', table),
  uniqueIndex('decision_reviews_pending_idx').on(table.tenantId, table.modelId).where(sql`status = 'pending'`),
  index('decision_reviews_model_idx').on(table.tenantId, table.modelId, table.createdAt),
  foreignKey({ name: 'decision_reviews_model_fk', columns: [table.tenantId, table.modelId], foreignColumns: [decisionModels.tenantId, decisionModels.id] }).onDelete('cascade'),
]);

/** Which version of each model a case decides with, chosen when the case is created (`cases.decision_pins`). */
export type DecisionPins = Record<string, { version: number; checksum: string; via: 'start' | 'publish' | 'fixed' | 'parent' }>;

/**
 * Every decision taken: the exact version, inputs, results and rules that applied. Append-only for the application,
 * and enough to take the decision again, years later, and compare.
 */
export const decisionEvaluations = pgTable('decision_evaluations', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: tenantIdColumn(),
  /** Of a case, when a workflow step took it; otherwise the caller of the API did. */
  caseId: uuid('case_id'),
  stepId: varchar('step_id', { length: 128 }),
  /** Execution of the step (`step#n`): unique in a case, so an interrupted step decides once. */
  label: varchar('label', { length: 160 }),
  modelId: uuid('model_id').notNull(),
  modelKey: varchar('model_key', { length: 96 }).notNull(),
  modelName: varchar('model_name', { length: 200 }).notNull(),
  version: integer('version').notNull(),
  checksum: varchar('checksum', { length: 64 }).notNull(),
  engineVersion: varchar('engine_version', { length: 16 }).notNull(),
  /** Decisions asked for. */
  decisions: text('decisions').array().notNull(),
  inputs: sealedJson<Record<string, unknown>>('decision_evaluations.inputs').notNull(),
  results: sealedJson<Record<string, unknown>>('decision_evaluations.results'),
  trace: sealedJson<unknown[]>('decision_evaluations.trace').default(sql`'[]'::jsonb`).notNull(),
  warnings: text('warnings').array().default(sql`'{}'::text[]`).notNull(),
  /** The decision could not be taken (a missing input, two rules at once…). */
  error: sealedJson<{ code: string; message: string }>('decision_evaluations.error'),
  /** SHA-256 of the exact inputs and results (34 digits). */
  inputHash: varchar('input_hash', { length: 64 }).notNull(),
  resultHash: varchar('result_hash', { length: 64 }).notNull(),
  /** `case` or `api`. */
  source: varchar('source', { length: 16 }).notNull(),
  evaluatedBy: varchar('evaluated_by', { length: 320 }),
  createdAt: timestamp('created_at', { mode: 'date', withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  ...tenantTable('decision_evaluations', table),
  uniqueIndex('decision_evaluations_step_idx').on(table.tenantId, table.caseId, table.label),
  index('decision_evaluations_model_idx').on(table.tenantId, table.modelId, table.createdAt),
  foreignKey({ name: 'decision_evaluations_model_fk', columns: [table.tenantId, table.modelId], foreignColumns: [decisionModels.tenantId, decisionModels.id] }),
  foreignKey({ name: 'decision_evaluations_case_fk', columns: [table.tenantId, table.caseId], foreignColumns: [cases.tenantId, cases.id] }).onDelete('cascade'),
]);
