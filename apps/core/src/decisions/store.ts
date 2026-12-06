import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, sql } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import {
  compileModel, DecisionError, decisionModelSchema, ENGINE_VERSION, evaluateModel, fromJson, canonical,
  type CompiledModel, type DecisionModel, type Evaluation,
} from '@repo/dmn';
import type { Databases, TenantDatabase } from '../clients/database.client';
import { DATABASES } from '../injector/tokens/databases.token';
import { auditEvents, decisionEvaluations, decisionModels, decisionVersions } from '../entities';
import { AuditWriter, type AuditActor } from '../services/audit.writer';
import { faultPoint } from '../engine/faults';

export type DecisionVersionRow = typeof decisionVersions.$inferSelect;
export type DecisionModelRow = typeof decisionModels.$inferSelect;
export type EvaluationRow = typeof decisionEvaluations.$inferSelect;

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

/** JSON with sorted keys: the same text whatever the storage did to the order. */
export const canonicalJson = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson((value as Record<string, unknown>)[k] ?? null)}`).join(',')}}`;
  return JSON.stringify(value ?? null);
};

/** Checksum of what decides: everything of a model but its examples and its diagram (positions, notes). */
export const modelChecksum = (model: DecisionModel) => {
  const { layout: _layout, tests: _tests, annotations: _annotations, ...rest } = JSON.parse(JSON.stringify(model)) as DecisionModel;
  return sha256(canonicalJson(rest));
};

/** A version whose stored model no longer matches its checksum: nothing is decided with it. */
export class TamperedDecisionError extends Error { }

// Versions are immutable: verified and compiled once per process.
const compiled = new Map<string, CompiledModel>();
const MAX_COMPILED = 200;

export function compileVersion(row: Pick<DecisionVersionRow, 'model' | 'checksum' | 'version'>): CompiledModel {
  // The exact content read from the database, with the checksum it is supposed to have: once verified, these very bytes
  // need not be parsed and canonicalised again. Any change to either misses the cache and is verified.
  const key = createHash('sha256').update(row.checksum).update(JSON.stringify(row.model)).digest('base64');
  const known = compiled.get(key);
  if (known) return known;
  const parsed = decisionModelSchema.parse(row.model);
  if (modelChecksum(parsed) !== row.checksum) throw new TamperedDecisionError(`The decision model "${parsed.name}" version ${row.version} does not match its checksum`);
  const fresh = compileModel(parsed);
  if (compiled.size >= MAX_COMPILED) compiled.delete(compiled.keys().next().value!);
  compiled.set(key, fresh);
  return fresh;
}

export interface Outcome {
  results: Record<string, unknown> | null;
  error: { code: string; message: string } | null;
  trace: Evaluation['trace'];
  warnings: string[];
  inputHash: string;
  resultHash: string;
}

/** Take a decision: pure, so taking it again gives the same outcome, errors included. */
export function decide(model: CompiledModel, inputs: Record<string, unknown>, decisions: string[]): Outcome {
  try {
    const e = evaluateModel(model, inputs, { decisions });
    return { results: e.results, error: null, trace: e.trace, warnings: e.warnings, inputHash: sha256(e.canonicalInputs), resultHash: sha256(e.canonicalResults) };
  } catch (error) {
    if (!(error instanceof DecisionError)) throw error;
    const failure = { code: error.code, message: error.message };
    return { results: null, error: failure, trace: [], warnings: [], inputHash: sha256(canonical(fromJson(inputs))), resultHash: sha256(canonicalJson(failure)) };
  }
}

/** A decision taken again gave something else: never expected, never ignored. */
export class DivergedDecisionError extends Error { }

export interface DecideInput {
  tenantId: string;
  caseId: string;
  stepId: string;
  label: string;
  modelKey: string;
  version: number;
  checksum: string;
  decisions: string[];
  inputs: Record<string, unknown>;
}
export interface DecideResult {
  evaluationId: string;
  model: { key: string; name: string; version: number };
  results: Record<string, unknown> | null;
  error: { code: string; message: string } | null;
  rules: Array<{ table: string; rules: number[] }>;
}

/** Decision models, their versions and the log of decisions, for the engine and the API. */
@Injectable()
export class DecisionStore {
  constructor(@Inject(DATABASES) private readonly databases: Databases, @Inject(AuditWriter) private readonly audit: AuditWriter) { }

  db(tenantId: string): TenantDatabase {
    return this.databases.forTenant(tenantId);
  }

  async modelByKey(tenantId: string, key: string): Promise<DecisionModelRow | null> {
    const [row] = await this.db(tenantId).select().from(decisionModels).where(eq(decisionModels.key, key)).limit(1);
    return row ?? null;
  }

  async activeVersion(tenantId: string, modelId: string): Promise<DecisionVersionRow | null> {
    const [row] = await this.db(tenantId).select().from(decisionVersions).where(and(eq(decisionVersions.modelId, modelId), eq(decisionVersions.status, 'active')))
      .orderBy(desc(decisionVersions.version)).limit(1);
    return row ?? null;
  }

  async version(tenantId: string, modelId: string, version: number): Promise<DecisionVersionRow | null> {
    const [row] = await this.db(tenantId).select().from(decisionVersions).where(and(eq(decisionVersions.modelId, modelId), eq(decisionVersions.version, version))).limit(1);
    return row ?? null;
  }

  /**
   * Take the decision of a case's step and write it down, once. Called inside a durable action: if the worker dies
   * after writing and before Restate journals the answer, the step runs again — the decision is taken again on the
   * same inputs with the same version and must be the one written down; anything else stops the case.
   */
  async decideForCase(input: DecideInput): Promise<DecideResult> {
    const { tenantId, caseId, label } = input;
    const model = await this.modelByKey(tenantId, input.modelKey);
    if (!model) throw new DivergedDecisionError(`The decision model "${input.modelKey}" does not exist`);
    const version = await this.version(tenantId, model.id, input.version);
    if (!version || version.checksum !== input.checksum) throw new DivergedDecisionError(`Version ${input.version} of "${model.name}" is not the one this case is pinned to`);
    const outcome = decide(compileVersion(version), input.inputs, input.decisions);
    faultPoint('decision.evaluated', `${tenantId}_${input.stepId}`);

    const db = this.db(tenantId);
    const [inserted] = await db.insert(decisionEvaluations).values({
      caseId, stepId: input.stepId, label, modelId: model.id, modelKey: model.key, modelName: String(version.model.name ?? model.name), version: version.version, checksum: version.checksum, engineVersion: ENGINE_VERSION,
      decisions: input.decisions, inputs: input.inputs, results: outcome.results, trace: outcome.trace, warnings: outcome.warnings, error: outcome.error,
      inputHash: outcome.inputHash, resultHash: outcome.resultHash, source: 'case',
    }).onConflictDoNothing().returning();
    faultPoint('decision.recorded', `${tenantId}_${input.stepId}`);
    const recorded = inserted ?? (await db.select().from(decisionEvaluations).where(and(eq(decisionEvaluations.caseId, caseId), eq(decisionEvaluations.label, label))).limit(1))[0];
    const rules = outcome.trace.flatMap((t) => t.tables.map((x) => ({ table: x.table, rules: x.matched.map((m) => m.rule) })));
    const actor: AuditActor = { type: 'workflow' };
    const target = { type: 'decision', id: recorded.id, name: recorded.modelName };
    // Who decided what by which rules: the values are in the log of decisions, for whoever may see the case.
    const details = { model: model.key, version: version.version, step: input.stepId, decisions: input.decisions, inputHash: outcome.inputHash, resultHash: outcome.resultHash, ...(outcome.error ? { error: outcome.error.code } : {}) };
    if (inserted) {
      await this.audit.record(tenantId, actor, 'decision.made', target, details, caseId);
    } else {
      const identical = recorded.inputHash === outcome.inputHash && recorded.resultHash === outcome.resultHash && recorded.checksum === version.checksum;
      if (!identical) {
        await this.audit.record(tenantId, actor, 'decision.diverged', target, { ...details, recorded: { inputHash: recorded.inputHash, resultHash: recorded.resultHash } }, caseId);
        throw new DivergedDecisionError(`Taking the decision of "${input.stepId}" again gave another result`);
      }
      const [made] = await db.select({ one: sql`1` }).from(auditEvents).where(and(eq(auditEvents.caseId, caseId), eq(auditEvents.action, 'decision.made'), eq(auditEvents.targetId, recorded.id))).limit(1);
      if (!made) await this.audit.record(tenantId, actor, 'decision.made', target, details, caseId);
      await this.audit.record(tenantId, actor, 'decision.reevaluated', target, { model: model.key, version: version.version, step: input.stepId, identical: true }, caseId);
    }
    return { evaluationId: recorded.id, model: { key: model.key, name: recorded.modelName, version: version.version }, results: outcome.results, error: outcome.error, rules };
  }

  /** Take a recorded decision again, with the version it was taken with, and compare. */
  async replay(tenantId: string, row: EvaluationRow) {
    const version = await this.version(tenantId, row.modelId, row.version);
    if (!version || version.checksum !== row.checksum) throw new TamperedDecisionError(`Version ${row.version} of "${row.modelName}" is not the one the decision was taken with`);
    const outcome = decide(compileVersion(version), row.inputs, row.decisions);
    return {
      id: row.id, identical: outcome.inputHash === row.inputHash && outcome.resultHash === row.resultHash,
      version: row.version, engineVersion: { recorded: row.engineVersion, now: ENGINE_VERSION },
      recorded: { results: row.results, error: row.error, resultHash: row.resultHash },
      replayed: { results: outcome.results, error: outcome.error, resultHash: outcome.resultHash },
    };
  }
}

export const toEvaluation = (row: EvaluationRow) => ({
  id: row.id, caseId: row.caseId, step: row.stepId, model: { key: row.modelKey, name: row.modelName, version: row.version }, checksum: row.checksum, engineVersion: row.engineVersion,
  decisions: row.decisions, inputs: row.inputs, results: row.results, trace: row.trace, warnings: row.warnings, error: row.error,
  inputHash: row.inputHash, resultHash: row.resultHash, source: row.source, evaluatedBy: row.evaluatedBy, createdAt: row.createdAt,
});
