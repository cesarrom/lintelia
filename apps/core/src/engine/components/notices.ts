import * as restate from '@restatedev/restate-sdk/fetch';
import { and, eq } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import { caseNotices } from '../../entities';
import { adverseActionNotice, reasonsProblem, reasonText, REGULATORS, type ConsumerReport } from '../../compliance/adverse-action';
import type { EngineComponent } from './types';
import { WORKFLOW_ACTOR } from './types';

const list = (value: unknown): string[] => (Array.isArray(value) ? value.flat() : [value]).filter((v) => v !== null && v !== undefined && String(v).trim() !== '').map((v) => String(v).trim());
const DAY_MS = 86_400_000;

/**
 * Tells an applicant about adverse action on credit, with its principal reasons, within 30 days of the application (12
 * CFR 1002.9). The notice is kept on the case, shown in the client's portal and app, and announced by an e-mail that
 * says nothing about it; without an e-mail address somebody has to post it. Refuses to give a notice without reasons.
 */
const adverseAction: EngineComponent = {
  definition: {
    type: 'case.adverse_action', version: 1, title: 'Adverse action notice', description: 'Tells an applicant that credit is denied, with the principal reasons and the disclosures of Regulation B and the FCRA; keeps the notice and its deadline.',
    icon: 'MailWarning', category: 'case', kind: 'automatic', source: { kind: 'builtin' },
    configSchema: {
      type: 'object', required: ['reasons', 'regulator'],
      properties: {
        reasons: { title: 'Principal reasons', description: 'codes or sentences, e.g. = steps.underwrite.`Principal Reasons`', type: ['array', 'string'], items: { type: 'string' }, 'x-expression': true },
        request: { type: 'string', title: 'What was requested', description: 'e.g. a personal loan of {{input.amount | money}}', 'x-expression': true },
        applicationDate: { type: 'string', title: 'Application received', description: 'the notice is due 30 days after; when empty, after the case started', 'x-expression': true },
        regulator: { type: 'string', title: 'Federal agency', enum: Object.keys(REGULATORS), 'x-enum-labels': ['OCC (national banks)', 'CFPB', 'FDIC', 'Federal Reserve', 'NCUA (credit unions)', 'FTC'] },
        creditorAddress: { type: 'string', title: 'Address of the creditor' },
        report: {
          type: 'object', title: 'Consumer report used', description: 'empty when none was',
          properties: {
            agency: { type: 'string', title: 'Reporting agency', 'x-expression': true }, address: { type: 'string', title: 'Address' }, phone: { type: 'string', title: 'Toll-free number' },
            score: { type: ['number', 'string', 'null'], title: 'Credit score', 'x-expression': true }, scoreDate: { type: ['string', 'null'], title: 'Date of the score', 'x-expression': true }, range: { type: 'string', title: 'Range', description: 'e.g. 300 to 850' },
            factors: { type: ['array', 'string', 'null'], title: 'Key factors', items: { type: 'string' }, 'x-expression': true },
          },
        },
      },
    },
    defaults: { regulator: 'cfpb' },
    summary: 'Reasons {{reasons}}',
    events: { static: ['done', 'failed'] },
    outputSchema: { type: 'object', additionalProperties: true },
  },
  async execute({ ctx, step, label, config, tenantId, caseId, deps }) {
    const reasons = [...new Set(list(config.reasons))];
    const problem = reasonsProblem(reasons);
    if (problem) {
      if (!step.events.some((e) => e.name === 'failed' && e.next.length)) throw new restate.TerminalError(`The notice "${step.name}" cannot be given: ${problem}`);
      return { event: 'failed', output: { error: problem } };
    }
    const notice = await ctx.run(`notice-${label}`, async () => {
      const [kase, tenant] = await Promise.all([deps.repository.getCase(tenantId, caseId), deps.loadTenant(tenantId)]);
      if (!kase) throw new restate.TerminalError('Case not found');
      const raw = (config.report ?? null) as (Omit<ConsumerReport, 'factors' | 'score'> & { factors?: unknown; score?: unknown }) | null;
      const score = raw?.score === null || raw?.score === undefined || raw.score === '' ? null : Number(raw.score);
      // A score that was not used is not disclosed; without a score and factors there was no report to speak of.
      const report: ConsumerReport | null = raw?.agency && (score !== null || list(raw.factors).length) ? { ...raw, score, factors: list(raw.factors) } : null;
      const received = config.applicationDate ? new Date(String(config.applicationDate)) : kase.createdAt;
      const dueAt = new Date((Number.isNaN(received.getTime()) ? kase.createdAt : received).getTime() + 30 * DAY_MS);
      const issuedAt = new Date();
      const { title, body } = adverseActionNotice({
        creditor: { name: tenant.name, address: config.creditorAddress ? String(config.creditorAddress) : undefined }, applicant: kase.applicantName ?? String(kase.data.fullName ?? kase.applicantEmail ?? 'Applicant'),
        reference: kase.reference, request: config.request ? String(config.request) : undefined, reasons, report, regulator: String(config.regulator ?? 'cfpb'), issuedAt,
      });
      const db = deps.repository.db(tenantId);
      const reach = kase.applicantEmail && kase.clientVisibility === 'full' && !kase.parentCaseId;
      const sha256 = createHash('sha256').update(body).digest('hex');
      const [row] = await db.insert(caseNotices).values({
        caseId, label, kind: 'adverse_action', title, body, dueAt, issuedAt, delivery: reach ? 'email' : 'post', sha256,
        details: { reasons: reasons.slice(0, 4).map((code) => ({ code, text: reasonText(code) })), report, regulator: config.regulator ?? 'cfpb', step: step.id },
      }).onConflictDoNothing().returning();
      if (row) {
        const late = issuedAt > dueAt;
        await deps.audit.record(tenantId, WORKFLOW_ACTOR, 'notice.issued', { type: 'notice', id: row.id, name: title }, { kind: row.kind, delivery: row.delivery, dueAt: dueAt.toISOString(), reasons: reasons.length, sha256, late }, caseId);
        if (late || row.delivery === 'post') await deps.repository.updateCase(tenantId, caseId, { flags: [...new Set([...kase.flags, ...(late ? ['late_notice'] : []), ...(row.delivery === 'post' ? ['post_notice'] : [])])] });
        return { id: row.id, to: reach ? kase.applicantEmail : null, reference: kase.reference };
      }
      // The step ran before: the notice was given, its e-mail may not have been.
      const [given] = await db.select({ id: caseNotices.id, delivery: caseNotices.delivery }).from(caseNotices).where(and(eq(caseNotices.caseId, caseId), eq(caseNotices.label, label))).limit(1);
      return { id: given.id, to: given.delivery === 'email' ? kase.applicantEmail : null, reference: kase.reference };
    });
    if (notice.to) {
      await ctx.run(`tell-${label}`, async () => {
        const tenant = await deps.loadTenant(tenantId);
        // Nothing about the decision in the e-mail: the notice is read after signing in.
        await deps.notifier.send(tenant, notice.to!, `A notice about your application ${notice.reference}`, ['There is a notice about your application. Sign in to read it.'], { label: 'Read the notice', url: deps.notifier.portalUrl(tenant, caseId) });
      });
    }
    return { event: 'done', output: { noticeId: notice.id, reasons: reasons.slice(0, 4) } };
  },
};

export const NOTICE_COMPONENTS: EngineComponent[] = [adverseAction];
