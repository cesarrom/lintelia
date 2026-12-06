import { Inject, Injectable, Scope } from '@nestjs/common';
import { and, desc, eq, gt, lte } from 'drizzle-orm';
import { diffModels, ENGINE_VERSION, type CompiledModel, type DecisionModel } from '@repo/dmn';
import type { Tenant, User } from '@repo/lintelia/schemas';
import { decisionEvaluations, decisionModels, decisionReviews, decisionVersions } from '../entities';
import { membersHolding } from '../access/catalog';
import { AccessNotifier } from '../access/notify';
import { TENANT } from '../injector/tokens/tenant.token';
import { USER } from '../injector/tokens/user.token';
import { AuditWriter, type AuditActor } from '../services/audit.writer';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError, UnprocessableError } from '../http/errors';
import { checkForPublishing, publishReport } from './check';
import { parseModel } from './parse';
import { pinMode } from './pins';
import { compileVersion, decide, DecisionStore, modelChecksum, type DecisionModelRow } from './store';
import { stepErrors, workflowsUsing } from './steps';

const TTL_MS = 14 * 24 * 3600_000;
/** How many recorded decisions the impact of a change is measured on. */
const IMPACT_SAMPLE = 200;
type ReviewRow = typeof decisionReviews.$inferSelect;

/**
 * The second person of a publication (docs/plans/18 §9). Whoever submits freezes the draft; somebody else who holds
 * `decisions:approve` and did not edit it reads what changed and what it would have changed, and approves or rejects
 * exactly that. The database holds the same rules (migration 0028).
 */
@Injectable({ scope: Scope.REQUEST })
export class DecisionReviewsService {
  constructor(
    @Inject(DecisionStore) private readonly store: DecisionStore,
    @Inject(TENANT) private readonly tenant: Tenant,
    @Inject(USER) private readonly user: User,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(AccessNotifier) private readonly notifier: AccessNotifier,
  ) { }

  private get db() { return this.store.db(this.tenant.id); }
  private get actor(): AuditActor { return { type: this.user.kind, id: this.user.userId, email: this.user.email }; }
  private get me() { return this.user.email.toLowerCase(); }

  private async require(key: string): Promise<DecisionModelRow> {
    const row = await this.store.modelByKey(this.tenant.id, key);
    if (!row) throw new NotFoundError('Decision model not found');
    return row;
  }

  /** Late ones end, whoever looks first. */
  private async expire(modelId: string) {
    await this.db.update(decisionReviews).set({ status: 'expired' }).where(and(eq(decisionReviews.modelId, modelId), eq(decisionReviews.status, 'pending'), lte(decisionReviews.expiresAt, new Date())));
  }

  async pendingRow(modelId: string): Promise<ReviewRow | null> {
    const [row] = await this.db.select().from(decisionReviews).where(and(eq(decisionReviews.modelId, modelId), eq(decisionReviews.status, 'pending'), gt(decisionReviews.expiresAt, new Date()))).limit(1);
    return row ?? null;
  }

  /** Why the caller cannot approve it (null: they can). */
  private obstacle(row: ReviewRow): string | null {
    if (row.status !== 'pending') return `It was ${row.status}`;
    if (row.submittedBy.toLowerCase() === this.me || row.submittedById === this.user.userId) return 'You submitted it: somebody else approves it';
    if (this.user.kind !== 'member') return 'Only a member can approve a publication';
    if (!this.user.permissions.includes('decisions:approve')) return 'Approving needs the permission "Approve decision models"';
    if (row.authors.includes(this.me)) return 'You edited it: somebody who did not approves it';
    return null;
  }

  present(row: ReviewRow) {
    const obstacle = this.obstacle(row);
    return {
      id: row.id, status: row.status, checksum: row.checksum, note: row.note, report: row.report, baseVersion: row.baseVersion, submittedBy: row.submittedBy, authors: row.authors,
      createdAt: row.createdAt, expiresAt: row.expiresAt, decidedBy: row.decidedBy, decidedAt: row.decidedAt, decisionReason: row.decisionReason,
      canApprove: !obstacle, obstacle, canWithdraw: row.status === 'pending' && (row.submittedBy.toLowerCase() === this.me || row.submittedById === this.user.userId),
    };
  }

  /** What stops this model from being published now: its own mistakes, or workflows it would break. */
  private async checked(row: DecisionModelRow, model: DecisionModel) {
    const check = checkForPublishing(model);
    if (!check.publishable) throw new UnprocessableError('The decision model cannot be published', check.problems.filter((p) => p.severity === 'error').map((p) => p.message));
    const checksum = modelChecksum(model);
    const active = await this.store.activeVersion(this.tenant.id, row.id);
    if (active?.checksum === checksum) throw new ConflictError(`Nothing changed since version ${active.version}`);
    // The workflows that follow the published version must still be able to use it.
    const broken = (await workflowsUsing(this.db, row.key)).flatMap((w) => w.steps.filter((s) => typeof pinMode(s.config) !== 'number').flatMap((s) => stepErrors(check.compiled, s).map((e) => `Workflow "${w.name}", step "${s.name}": ${e}`)));
    if (broken.length) throw new UnprocessableError('Published workflows could not use this version', broken);
    return { check, checksum, active };
  }

  async submit(key: string, options: { note?: string } = {}) {
    const row = await this.require(key);
    const model = parseModel(row.draft);
    await this.expire(row.id);
    const { check, checksum, active } = await this.checked(row, model);
    if (await this.pendingRow(row.id)) throw new ConflictError('A submission of this model is waiting for approval: withdraw it first');
    const authors = [...new Set(row.draftAuthors.map((a) => a.toLowerCase()))];
    const approvers = (await membersHolding(this.db, 'decisions:approve')).filter((m) => m.email.toLowerCase() !== this.me && m.userId !== this.user.userId && !authors.includes(m.email.toLowerCase()));
    if (!approvers.length) throw new ConflictError('Nobody else can approve it: a decision is published by two people, and the second holds "Approve decision models" and did not edit it');
    let review: ReviewRow;
    try {
      [review] = await this.db.insert(decisionReviews).values({
        modelId: row.id, model: model as never, checksum, report: publishReport(model, check), note: options.note?.trim().slice(0, 2000) || null, baseVersion: active?.version ?? null,
        submittedById: this.user.userId, submittedBy: this.user.email, authors, expiresAt: new Date(Date.now() + TTL_MS),
      }).returning();
    } catch (error) {
      if (String((error as { cause?: { code?: string } }).cause?.code) === '23505') throw new ConflictError('Someone else just submitted this model');
      throw error;
    }
    await this.audit.record(this.tenant.id, this.actor, 'decision_model.submitted', { type: 'decision_model', id: row.id, name: row.name }, { key, checksum, review: review.id, baseVersion: review.baseVersion, note: review.note });
    await this.tell(approvers.map((a) => a.email), `Decision waiting for your approval: ${row.name}`, [`${this.user.email} submitted "${row.name}" for publication${review.note ? `: ${review.note}` : '.'}`, 'Read what changed, and approve or reject it. It expires in 14 days.'], key);
    return { key, status: 'pending_approval' as const, review: this.present(review) };
  }

  /** The submission waiting, with what changed and what it would have changed. */
  async pending(key: string) {
    const row = await this.require(key);
    const review = await this.pendingRow(row.id);
    if (!review) return { review: null };
    const model = parseModel(review.model);
    const base = review.baseVersion ? await this.store.version(this.tenant.id, row.id, review.baseVersion) : null;
    return { review: this.present(review), model, changes: diffModels(base ? parseModel(base.model) : null, model), impact: await this.impact(row, checkForPublishing(model).compiled) };
  }

  async history(key: string) {
    const row = await this.require(key);
    await this.expire(row.id);
    return (await this.db.select().from(decisionReviews).where(eq(decisionReviews.modelId, row.id)).orderBy(desc(decisionReviews.createdAt)).limit(50)).map((r) => this.present(r));
  }

  /** Take the latest recorded decisions again with another model: how many would have come out differently? Counts only. */
  private async impact(row: DecisionModelRow, compiled: CompiledModel) {
    const sample = await this.db.select().from(decisionEvaluations).where(eq(decisionEvaluations.modelId, row.id)).orderBy(desc(decisionEvaluations.createdAt)).limit(IMPACT_SAMPLE);
    const byDecision: Record<string, number> = {};
    let different = 0;
    let failing = 0;
    for (const e of sample) {
      const outcome = decide(compiled, e.inputs, e.decisions);
      if (outcome.error) { if (!e.error) failing += 1; continue; }
      if (outcome.resultHash === e.resultHash) continue;
      different += 1;
      for (const [name, value] of Object.entries(outcome.results ?? {})) if (JSON.stringify(value) !== JSON.stringify(e.results?.[name] ?? null)) byDecision[name] = (byDecision[name] ?? 0) + 1;
    }
    return { sample: sample.length, different, failing, byDecision };
  }

  private async deciding(key: string) {
    const row = await this.require(key);
    await this.expire(row.id);
    const review = await this.pendingRow(row.id);
    if (!review) throw new ConflictError('Nothing is waiting for approval');
    return { row, review };
  }

  async approve(key: string, options: { reason?: string; checksum?: string } = {}) {
    const { row, review } = await this.deciding(key);
    const obstacle = this.obstacle(review);
    if (obstacle) throw new ForbiddenError(obstacle);
    // The approver says what they read: a submission replaced meanwhile is not approved by accident.
    if (options.checksum !== undefined && options.checksum !== review.checksum) throw new ConflictError('The submission changed since you opened it: read it again');
    const model = parseModel(review.model);
    if (modelChecksum(model) !== review.checksum) throw new ConflictError('The submission does not match its checksum');
    const { check, active } = await this.checked(row, model);
    if ((active?.version ?? null) !== review.baseVersion) throw new ConflictError('Another version was published meanwhile: submit it again');
    const [latest] = await this.db.select({ version: decisionVersions.version }).from(decisionVersions).where(eq(decisionVersions.modelId, row.id)).orderBy(desc(decisionVersions.version)).limit(1);
    const version = (latest?.version ?? 0) + 1;
    const report = publishReport(model, check);
    try {
      await this.db.transaction(async (tx) => {
        const [decided] = await tx.update(decisionReviews).set({ status: 'approved', decidedById: this.user.userId, decidedBy: this.user.email, decidedAt: new Date(), decisionReason: options.reason?.trim().slice(0, 2000) || null })
          .where(and(eq(decisionReviews.id, review.id), eq(decisionReviews.status, 'pending'))).returning({ id: decisionReviews.id });
        if (!decided) throw new ConflictError('It was decided meanwhile');
        await tx.update(decisionVersions).set({ status: 'retired' }).where(and(eq(decisionVersions.modelId, row.id), eq(decisionVersions.status, 'active')));
        await tx.insert(decisionVersions).values({ modelId: row.id, version, model: model as never, checksum: review.checksum, engineVersion: ENGINE_VERSION, report, note: review.note, publishedBy: review.submittedBy, approvedBy: this.user.email, reviewId: review.id });
        // The draft starts over, unless it was edited since it was submitted.
        const [current] = await tx.select({ draft: decisionModels.draft }).from(decisionModels).where(eq(decisionModels.id, row.id)).limit(1);
        if (modelChecksum(parseModel(current.draft)) === review.checksum) await tx.update(decisionModels).set({ draftAuthors: [] }).where(eq(decisionModels.id, row.id));
      });
    } catch (error) {
      if (String((error as { cause?: { code?: string } }).cause?.code) === '23505') throw new ConflictError('Someone else just published this model: reload and try again');
      throw error;
    }
    await this.audit.record(this.tenant.id, this.actor, 'decision_model.published', { type: 'decision_model', id: row.id, name: row.name }, {
      key, version, checksum: review.checksum, review: review.id, submittedBy: review.submittedBy, approvedBy: this.user.email, note: review.note, reason: options.reason?.trim() || null, warnings: report.warnings.length, acceptedGaps: report.acceptedGaps, permittedUses: report.permittedUses,
    });
    await this.tell([review.submittedBy], `Decision published: ${row.name}, version ${version}`, [`${this.user.email} approved "${row.name}": version ${version} decides new cases from now on.`], key);
    return { key, version, checksum: review.checksum, status: 'active' as const, warnings: report.warnings, submittedBy: review.submittedBy, approvedBy: this.user.email };
  }

  async reject(key: string, reason?: string) {
    const { row, review } = await this.deciding(key);
    const obstacle = this.obstacle(review);
    if (obstacle) throw new ForbiddenError(obstacle);
    if (!reason?.trim()) throw new BadRequestError('Say why it is rejected');
    const decided = await this.end(review, 'rejected', reason.trim().slice(0, 2000));
    await this.audit.record(this.tenant.id, this.actor, 'decision_model.rejected', { type: 'decision_model', id: row.id, name: row.name }, { key, review: review.id, submittedBy: review.submittedBy, reason: reason.trim() });
    await this.tell([review.submittedBy], `Decision not approved: ${row.name}`, [`${this.user.email} rejected "${row.name}".`, `Reason: ${reason.trim()}`], key);
    return this.present(decided);
  }

  /** The submitter takes it back. */
  async withdraw(key: string) {
    const { row, review } = await this.deciding(key);
    if (review.submittedBy.toLowerCase() !== this.me) throw new ForbiddenError('Only who submitted it can withdraw it');
    const ended = await this.end(review, 'withdrawn', null);
    await this.audit.record(this.tenant.id, this.actor, 'decision_model.withdrawn', { type: 'decision_model', id: row.id, name: row.name }, { key, review: review.id });
    return this.present(ended);
  }

  private async end(review: ReviewRow, status: 'rejected' | 'withdrawn', reason: string | null) {
    const [row] = await this.db.update(decisionReviews).set({ status, decidedById: this.user.userId, decidedBy: this.user.email, decidedAt: new Date(), decisionReason: reason })
      .where(and(eq(decisionReviews.id, review.id), eq(decisionReviews.status, 'pending'))).returning();
    if (!row) throw new ConflictError('It was decided meanwhile');
    return row;
  }

  private async tell(to: string[], subject: string, lines: string[], key: string) {
    await this.notifier.send(this.tenant, { to, subject, lines, link: `/app/decisions/${key}` }).catch((error) => console.error('could not send the decision review e-mail', error.message));
  }
}
