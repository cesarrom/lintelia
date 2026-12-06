import { Inject, Injectable, Scope } from '@nestjs/common';
import { and, desc, eq, gt, sql } from 'drizzle-orm';
import { compileModel, DECISION_USES, decisionModelSchema, ENGINE_VERSION, exportDmn, importDmn, topDecisions, requiredInputs, type DecisionModel, type DecisionUse, type Problem } from '@repo/dmn';
import type { Tenant, User } from '@repo/lintelia/schemas';
import { cases, decisionEvaluations, decisionModels, decisionReviews, decisionVersions } from '../entities';
import { TENANT } from '../injector/tokens/tenant.token';
import { USER } from '../injector/tokens/user.token';
import { AuditWriter, type AuditActor } from '../services/audit.writer';
import { CasesService } from '../services/cases.service';
import { BadRequestError, ConflictError, NotFoundError, UnprocessableError } from '../http/errors';
import { compileVersion, decide, DecisionStore, modelChecksum, toEvaluation, type DecisionModelRow } from './store';
import { workflowsUsing } from './steps';
import { checkForPublishing } from './check';
import { parseModel } from './parse';
import { DecisionReviewsService } from './reviews.service';
import { pinMode } from './pins';
import { DECISION_TEMPLATES } from './templates';

const KEY = /^[a-z][a-z0-9-]{0,63}$/;
const slug = (name: string) => name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^[^a-z]+|-+$/g, '').slice(0, 56) || 'decision';

/**
 * Decision models of an institution (docs/plans/18): drafts, checks, publishing, versions, and taking decisions through
 * the API. Publishing refuses models with mistakes, tables with gaps or overlaps their hit policy forbids, failing
 * examples, and versions the published workflows could no longer use.
 */
@Injectable({ scope: Scope.REQUEST })
export class DecisionsService {
  constructor(
    @Inject(DecisionStore) private readonly store: DecisionStore,
    @Inject(TENANT) private readonly tenant: Tenant,
    @Inject(USER) private readonly user: User,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(CasesService) private readonly cases: CasesService,
    @Inject(DecisionReviewsService) private readonly reviews: DecisionReviewsService,
  ) { }

  private get db() { return this.store.db(this.tenant.id); }
  private get actor(): AuditActor { return { type: this.user.kind, id: this.user.userId, email: this.user.email }; }

  private async require(key: string): Promise<DecisionModelRow> {
    const row = KEY.test(key) ? await this.store.modelByKey(this.tenant.id, key) : null;
    if (!row) throw new NotFoundError('Decision model not found');
    return row;
  }

  private async requireVersion(key: string, version: number) {
    const model = await this.require(key);
    const row = Number.isInteger(version) ? await this.store.version(this.tenant.id, model.id, version) : null;
    if (!row) throw new NotFoundError(`"${model.name}" has no version ${version}`);
    return { model, row };
  }

  templates() {
    return DECISION_TEMPLATES.map(({ id, name, category, description, model }) => ({
      id, name, category, description, decisions: model.decisions.length, tables: model.decisions.filter((d) => d.logic.kind === 'table').length,
    }));
  }

  async list() {
    const models = await this.db.select().from(decisionModels).orderBy(decisionModels.name);
    const versions = await this.db.select({ modelId: decisionVersions.modelId, version: decisionVersions.version, status: decisionVersions.status, checksum: decisionVersions.checksum, publishedAt: decisionVersions.publishedAt, publishedBy: decisionVersions.publishedBy }).from(decisionVersions);
    const counts = await this.db.select({ modelId: decisionEvaluations.modelId, count: sql<number>`count(*)::int` }).from(decisionEvaluations).groupBy(decisionEvaluations.modelId);
    const waiting = await this.db.select({ modelId: decisionReviews.modelId, submittedBy: decisionReviews.submittedBy, createdAt: decisionReviews.createdAt }).from(decisionReviews).where(and(eq(decisionReviews.status, 'pending'), gt(decisionReviews.expiresAt, new Date())));
    return models.map((m) => {
      const pending = waiting.find((w) => w.modelId === m.id);
      const mine = versions.filter((v) => v.modelId === m.id).sort((a, b) => b.version - a.version);
      const active = mine.find((v) => v.status === 'active');
      const draft = decisionModelSchema.safeParse(m.draft);
      return {
        key: m.key, name: m.name, description: m.description, activeVersion: active?.version ?? null, versions: mine.length,
        publishedAt: active?.publishedAt ?? null, publishedBy: active?.publishedBy ?? null, updatedAt: m.updatedAt, updatedBy: m.updatedBy,
        decisions: draft.success ? draft.data.decisions.length : 0, inputs: draft.success ? draft.data.inputs.length : 0, tests: draft.success ? draft.data.tests.length : 0,
        changed: draft.success ? modelChecksum(draft.data) !== active?.checksum : true, evaluations: counts.find((c) => c.modelId === m.id)?.count ?? 0,
        use: draft.success ? draft.data.conduct?.use ?? null : null, review: pending ? { submittedBy: pending.submittedBy, createdAt: pending.createdAt } : null,
      };
    });
  }

  /** What the workflow editor needs to map inputs and branch on results: published models and, for editing, drafts. */
  async catalog(options: { drafts?: boolean } = {}) {
    const models = await this.db.select().from(decisionModels).orderBy(decisionModels.name);
    const out = [];
    for (const m of models) {
      const active = await this.store.activeVersion(this.tenant.id, m.id);
      if (!active && !options.drafts) continue;
      const draft = active ? null : decisionModelSchema.safeParse(m.draft);
      if (draft && !draft.success) continue;
      const compiled = active ? compileVersion(active) : compileModel(draft!.data!);
      const top = topDecisions(compiled);
      out.push({
        key: m.key, name: m.name, description: m.description, version: active?.version ?? null,
        inputs: compiled.model.inputs.map((i) => ({ name: i.name, type: i.type, optional: !!i.optional, description: i.description ?? null, allowedValues: i.allowedValues ?? null })),
        decisions: compiled.model.decisions.map((d) => {
          const logic = compiled.decisions.get(d.id)?.logic;
          const outputs = logic?.kind === 'table' ? logic.outputs.map((o) => ({ name: o.name, type: o.type.base, values: o.allowed ? o.allowed.map((v) => String(v)) : o.type.base === 'boolean' ? ['true', 'false'] : null }))
            : [{ name: null, type: compiled.decisions.get(d.id)?.type.base ?? 'Any', values: compiled.decisions.get(d.id)?.type.base === 'boolean' ? ['true', 'false'] : null }];
          return { name: d.name, question: d.question ?? null, kind: d.logic.kind, rules: d.logic.kind === 'table' ? d.logic.rules.length : null, hitPolicy: d.logic.kind === 'table' ? d.logic.hitPolicy : null, top: top.includes(d.id), inputs: requiredInputs(compiled, [d.id]).map((i) => compiled.inputs.get(i)!.name), outputs };
        }),
      });
    }
    return out;
  }

  private async freeKey(wanted: string) {
    const taken = new Set((await this.db.select({ key: decisionModels.key }).from(decisionModels)).map((r) => r.key));
    let key = wanted;
    for (let n = 2; taken.has(key); n++) key = `${wanted}-${n}`;
    return key;
  }

  async create(input: { name?: string; key?: string; model?: unknown; use?: string }, details: Record<string, unknown> = {}) {
    const model = input.model !== undefined ? parseModel(input.model) : blankModel(String(input.name ?? '').trim() || 'New decision');
    if (input.use !== undefined) {
      if (!(DECISION_USES as readonly string[]).includes(input.use)) throw new BadRequestError(`use is one of ${DECISION_USES.join(', ')}`);
      model.conduct = { ...model.conduct, use: input.use as DecisionUse };
    }
    if (input.name?.trim()) model.name = input.name.trim().slice(0, 200);
    if (input.key !== undefined && !KEY.test(input.key)) throw new BadRequestError('A key has lower-case letters, digits and -');
    if (input.key && await this.store.modelByKey(this.tenant.id, input.key)) throw new ConflictError(`There is already a decision model "${input.key}"`);
    const key = input.key ?? await this.freeKey(slug(model.name));
    const [row] = await this.db.insert(decisionModels).values({ key, name: model.name, description: model.description ?? null, draft: model as never, createdBy: this.user.email, updatedBy: this.user.email, draftAuthors: [this.user.email.toLowerCase()] }).returning();
    await this.audit.record(this.tenant.id, this.actor, 'decision_model.created', { type: 'decision_model', id: row.id, name: row.name }, { key, ...details });
    return this.get(key);
  }

  async useTemplate(id: string) {
    const template = DECISION_TEMPLATES.find((t) => t.id === id);
    if (!template) throw new NotFoundError('Unknown template');
    return this.create({ model: template.model, key: await this.freeKey(template.id) }, { template: id });
  }

  async import(xml: string, key?: string) {
    let imported: ReturnType<typeof importDmn>;
    try { imported = importDmn(xml); } catch (error) { throw new UnprocessableError('This DMN file cannot be imported', [(error as Error).message]); }
    const result = key ? await this.save(key, imported.model) : await this.create({ model: imported.model }, { imported: true });
    return { ...result, warnings: imported.warnings };
  }

  async get(key: string) {
    const row = await this.require(key);
    const model = parseModel(row.draft);
    const versions = await this.versions(key);
    const active = versions.find((v) => v.status === 'active');
    const waiting = await this.reviews.pendingRow(row.id);
    return {
      review: waiting ? this.reviews.present(waiting) : null,
      key: row.key, name: row.name, description: row.description, model, updatedAt: row.updatedAt, updatedBy: row.updatedBy,
      versions, activeVersion: active?.version ?? null, changed: modelChecksum(model) !== active?.checksum,
      check: this.check(model), usage: (await workflowsUsing(this.db, key)).map((w) => ({ id: w.id, name: w.name, version: w.version, steps: w.steps.map((s) => ({ id: s.id, name: s.name, pin: pinMode(s.config) })) })),
    };
  }

  check(raw: unknown) {
    const { problems, tables, tests, publishable } = checkForPublishing(parseModel(raw));
    return { problems, tables, tests, publishable };
  }

  async versions(key: string) {
    const model = await this.require(key);
    const rows = await this.db.select({
      version: decisionVersions.version, status: decisionVersions.status, checksum: decisionVersions.checksum, engineVersion: decisionVersions.engineVersion, note: decisionVersions.note, report: decisionVersions.report,
      publishedAt: decisionVersions.publishedAt, publishedBy: decisionVersions.publishedBy, approvedBy: decisionVersions.approvedBy,
    }).from(decisionVersions).where(eq(decisionVersions.modelId, model.id)).orderBy(desc(decisionVersions.version));
    const used = await this.db.select({ version: decisionEvaluations.version, count: sql<number>`count(*)::int` }).from(decisionEvaluations).where(eq(decisionEvaluations.modelId, model.id)).groupBy(decisionEvaluations.version);
    const open = await this.db.select({ version: sql<number>`(${cases.decisionPins} -> ${key} ->> 'version')::int`, count: sql<number>`count(*)::int` }).from(cases)
      .where(and(sql`${cases.decisionPins} ? ${key}`, sql`${cases.completedAt} is null`)).groupBy(sql`1`);
    return rows.map((r) => ({ ...r, evaluations: used.find((u) => u.version === r.version)?.count ?? 0, openCases: open.find((o) => o.version === r.version)?.count ?? 0 }));
  }

  async versionModel(key: string, version: number) {
    const { row } = await this.requireVersion(key, version);
    compileVersion(row);
    return { version: row.version, status: row.status, checksum: row.checksum, model: parseModel(row.model) };
  }

  async save(key: string, raw: unknown) {
    const row = await this.require(key);
    const model = parseModel(raw);
    await this.db.update(decisionModels).set({ draft: model as never, name: model.name, description: model.description ?? null, updatedBy: this.user.email, draftAuthors: [...new Set([...row.draftAuthors, this.user.email.toLowerCase()])] }).where(eq(decisionModels.id, row.id));
    return this.get(key);
  }

  /** The draft becomes what a version says. */
  async restore(key: string, version: number) {
    const { model, row } = await this.requireVersion(key, version);
    const saved = await this.save(key, row.model);
    await this.audit.record(this.tenant.id, this.actor, 'decision_model.restored', { type: 'decision_model', id: model.id, name: model.name }, { version });
    return saved;
  }

  /** No new cases with this model (open cases keep deciding with their version). */
  async retire(key: string) {
    const row = await this.require(key);
    const users = (await workflowsUsing(this.db, key)).filter((w) => w.steps.some((s) => typeof pinMode(s.config) !== 'number'));
    if (users.length) throw new ConflictError(`Published workflows use it: ${users.map((u) => `"${u.name}"`).join(', ')}`);
    const retired = await this.db.update(decisionVersions).set({ status: 'retired' }).where(and(eq(decisionVersions.modelId, row.id), eq(decisionVersions.status, 'active'))).returning();
    if (retired.length) await this.audit.record(this.tenant.id, this.actor, 'decision_model.retired', { type: 'decision_model', id: row.id, name: row.name }, { version: retired[0].version });
    return { key, retiredVersion: retired[0]?.version ?? null };
  }

  async remove(key: string) {
    const row = await this.require(key);
    const [any] = await this.db.select({ version: decisionVersions.version }).from(decisionVersions).where(eq(decisionVersions.modelId, row.id)).limit(1);
    if (any) throw new ConflictError('It has been published: its versions are part of the record. Retire it instead');
    await this.db.delete(decisionModels).where(eq(decisionModels.id, row.id));
    await this.audit.record(this.tenant.id, this.actor, 'decision_model.deleted', { type: 'decision_model', id: row.id, name: row.name }, { key });
  }

  /** A model as a DMN file: it leaves the platform, and who took it is on record. */
  async dmn(key: string, version?: number) {
    const row = await this.require(key);
    const model = parseModel(version === undefined ? row.draft : (await this.requireVersion(key, version)).row.model);
    await this.audit.record(this.tenant.id, this.actor, 'decision_model.exported', { type: 'decision_model', id: row.id, name: row.name }, { key, version: version ?? 'draft' });
    return exportDmn(model);
  }

  /** Try the draft (nothing is recorded). */
  async tryDraft(key: string, input: { inputs?: Record<string, unknown>; decisions?: string[]; model?: unknown }) {
    const model = input.model !== undefined ? parseModel(input.model) : parseModel((await this.require(key)).draft);
    const outcome = decide(compileModel(model), asRecord(input.inputs), names(input.decisions));
    return { results: outcome.results, error: outcome.error, trace: outcome.trace, warnings: outcome.warnings };
  }

  /** Take a decision with a published version, for the institution's own systems: recorded like any other. */
  async evaluate(key: string, input: { inputs?: Record<string, unknown>; decisions?: string[]; version?: number }) {
    const model = await this.require(key);
    const row = input.version !== undefined ? (await this.requireVersion(key, Number(input.version))).row : await this.store.activeVersion(this.tenant.id, model.id);
    if (!row) throw new ConflictError(`"${model.name}" is not published`);
    const compiled = compileVersion(row);
    const inputs = JSON.parse(JSON.stringify(asRecord(input.inputs))) as Record<string, unknown>;
    const wanted = names(input.decisions);
    const decisions = wanted.length ? wanted : topDecisions(compiled).map((id) => compiled.decisions.get(id)!.name);
    const outcome = decide(compiled, inputs, decisions);
    const [saved] = await this.db.insert(decisionEvaluations).values({
      modelId: model.id, modelKey: key, modelName: model.name, version: row.version, checksum: row.checksum, engineVersion: ENGINE_VERSION, decisions, inputs,
      results: outcome.results, trace: outcome.trace, warnings: outcome.warnings, error: outcome.error, inputHash: outcome.inputHash, resultHash: outcome.resultHash,
      source: 'api', evaluatedBy: this.user.email,
    }).returning();
    return toEvaluation(saved);
  }

  /** Decisions a case took, in order, with the versions it is pinned to. */
  async ofCase(caseId: string) {
    await this.cases.assertVisible(caseId);
    const [kase] = await this.db.select({ pins: cases.decisionPins }).from(cases).where(eq(cases.id, caseId)).limit(1);
    const rows = await this.db.select().from(decisionEvaluations).where(eq(decisionEvaluations.caseId, caseId)).orderBy(decisionEvaluations.createdAt, decisionEvaluations.label);
    return { pins: kase?.pins ?? {}, decisions: rows.map(toEvaluation) };
  }

  /** Take every decision of a case again, with the versions it was taken with (audited). */
  async replayCase(caseId: string) {
    await this.cases.assertVisible(caseId);
    const rows = await this.db.select().from(decisionEvaluations).where(eq(decisionEvaluations.caseId, caseId)).orderBy(decisionEvaluations.createdAt, decisionEvaluations.label);
    const replays = [];
    for (const row of rows) replays.push(await this.store.replay(this.tenant.id, row));
    const identical = replays.every((r) => r.identical);
    await this.audit.record(this.tenant.id, this.actor, 'decision.replayed', { type: 'case', id: caseId }, { decisions: replays.length, identical, ...(identical ? {} : { differing: replays.filter((r) => !r.identical).map((r) => r.id) }) }, caseId);
    return { identical, replays };
  }

  private async evaluation(id: string) {
    const [row] = /^[0-9a-f-]{36}$/i.test(id) ? await this.db.select().from(decisionEvaluations).where(eq(decisionEvaluations.id, id)).limit(1) : [];
    if (!row) throw new NotFoundError('Decision not found');
    // Of a case: whoever may see the case. Taken through the API: the caller, or oversight.
    if (row.caseId) await this.cases.assertVisible(row.caseId);
    else if (row.evaluatedBy !== this.user.email && !this.user.permissions.includes('cases:read_all')) throw new NotFoundError('Decision not found');
    return row;
  }

  async evaluationById(id: string) { return toEvaluation(await this.evaluation(id)); }
  async replay(id: string) { return this.store.replay(this.tenant.id, await this.evaluation(id)); }

  /** Latest decisions of a model, without what they were taken on (that is the case's). */
  async recent(key: string) {
    const model = await this.require(key);
    const rows = await this.db.select({
      id: decisionEvaluations.id, caseId: decisionEvaluations.caseId, reference: cases.reference, step: decisionEvaluations.stepId, version: decisionEvaluations.version, source: decisionEvaluations.source,
      decisions: decisionEvaluations.decisions, failed: sql<boolean>`${decisionEvaluations.error} is not null`, createdAt: decisionEvaluations.createdAt,
    }).from(decisionEvaluations).leftJoin(cases, eq(cases.id, decisionEvaluations.caseId)).where(eq(decisionEvaluations.modelId, model.id)).orderBy(desc(decisionEvaluations.createdAt)).limit(50);
    return rows;
  }
}

const asRecord = (value: unknown): Record<string, unknown> => {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) throw new BadRequestError('inputs is an object: input name → value');
  return value as Record<string, unknown>;
};
const names = (value: unknown): string[] => {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || !value.every((v) => typeof v === 'string')) throw new BadRequestError('decisions is a list of names');
  return value as string[];
};

/** A first table to edit: one input, one decision. */
function blankModel(name: string): DecisionModel {
  return decisionModelSchema.parse({
    name, inputs: [{ id: 'in_amount', name: 'Amount', type: 'number' }],
    decisions: [{
      id: 'de_outcome', name: 'Outcome', type: 'string', requires: { inputs: ['in_amount'] },
      logic: {
        kind: 'table', hitPolicy: 'U', inputs: [{ id: 'i1', expression: 'Amount' }], outputs: [{ id: 'o1', name: 'Outcome', type: 'string', allowedValues: '"approve", "refer"' }],
        rules: [{ id: 'r1', when: ['<= 1000'], then: ['"approve"'] }, { id: 'r2', when: ['> 1000'], then: ['"refer"'] }],
      },
    }],
  });
}
export type { Problem };
