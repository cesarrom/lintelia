import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { Api, expectStatus } from './api';
import { env } from './env';
import { POLICY_CHANGES } from '../fixtures/decisions/changes';
import type { Institution } from './scenario';

/** The decision scenarios: 30 vectors each, expected results of three versions of the policy (fixtures/decisions/oracle.py). */
export type Vector = { name: string; inputs: Record<string, any>; expected: Record<'v1' | 'v2' | 'v3', Record<string, unknown>> };

export interface DecisionScenario {
  id: string;
  /** Key of the model and id of its template. */
  model: string;
  /** Workflow template that decides with it. */
  workflow: string;
  /** First decision step of the workflow, and the one after people decided. */
  step: string;
  finalStep: string;
  vectors: Vector[];
  /** Inputs of the workflow from the inputs of the model. */
  caseInputs(inputs: Record<string, any>, name: string): Record<string, unknown>;
  /** How a case ends or waits, from what was decided. */
  outcome(expected: Record<string, any>): 'approved' | 'rejected' | 'review';
}

const vectorsOf = (id: string) => (JSON.parse(readFileSync(join(import.meta.dirname, `../fixtures/decisions/${id}.vectors.json`), 'utf8')) as { vectors: Vector[] }).vectors;

export const SCENARIOS: DecisionScenario[] = [
  {
    id: 'SCN-13', model: 'loan-underwriting', workflow: 'loan-decision', step: 'underwrite', finalStep: 'final_terms', vectors: vectorsOf('loan-underwriting'),
    caseInputs: (i, name) => ({
      fullName: name, amount: i['Requested Amount'], termMonths: i['Term Months'], annualIncome: i['Annual Income'], monthlyObligations: i['Monthly Obligations'], creditScore: i['Credit Score'],
      scoreFactors: i['Score Factors'], incomeSource: i['Income Source'], dateOfBirth: i['Date of Birth'], applicationDate: i['Application Date'],
    }),
    outcome: (e) => (e.Outcome === 'decline' ? 'rejected' : e.Outcome === 'approve' && (e.Authority as any).role === 'automatic' ? 'approved' : 'review'),
  },
  {
    id: 'SCN-14', model: 'customer-risk', workflow: 'customer-risk-rating', step: 'rate', finalStep: 'confirm', vectors: vectorsOf('customer-risk'),
    caseInputs: (i, name) => ({
      customerName: name, customerType: i['Customer Type'], countryRisk: i['Country Risk'], pep: i['PEP Status'], sanctions: i['Sanctions Match'], adverseMedia: i['Adverse Media'], products: i.Products,
      turnover: i['Monthly Turnover'], channel: i.Channel, ownershipLayers: i['Ownership Layers'], onboardingDate: i['Onboarding Date'],
    }),
    outcome: (e) => (e['Due Diligence'] === 'refuse' ? 'rejected' : e['Due Diligence'] === 'simplified' ? 'approved' : 'review'),
  },
  {
    id: 'SCN-15', model: 'card-dispute', workflow: 'card-dispute', step: 'triage', finalStep: 'settle', vectors: vectorsOf('card-dispute'),
    caseInputs: (i, name) => ({
      merchant: name, statementDate: i['Statement Date'], disputeDate: i['Dispute Date'], amount: i.Amount, cardType: i['Card Type'], reason: i.Reason, pointOfSale: i['Point Of Sale'],
      daysToReport: i['Days To Report'], disputesLastYear: i['Disputes Last Year'], accountAge: i['Account Age'],
    }),
    outcome: (e) => ({ reject: 'rejected', automatic: 'approved' } as Record<string, 'rejected' | 'approved'>)[(e.Route as any).queue] ?? 'review',
  },
];

/** An institution where two people publish: who edits and submits, and the compliance officer who approves. */
export interface Publishers { members: Record<string, any> }
const editorOf = (inst: Publishers) => Api.as(inst.members.designer);

/** The model from its template, published as version 1. */
export async function publishModelV1(inst: Publishers, model: string) {
  const created = await editorOf(inst).post(`/decisions/templates/${model}/use`);
  expectStatus(created, 201);
  expect(created.body.key).toBe(model);
  return publishModel(inst, model, 1);
}
/** Submitted by the designer, approved by compliance: nothing else publishes. */
export async function publishModel(inst: Publishers, model: string, version: number) {
  const submitted = await editorOf(inst).post(`/decisions/${model}/publish`, { note: `version ${version}` });
  expectStatus(submitted, 202);
  expect(submitted.body.status).toBe('pending_approval');
  const published = await Api.as(inst.members.mlro).post(`/decisions/${model}/review/approve`, { reason: 'Reviewed', checksum: submitted.body.review.checksum });
  expectStatus(published, 200);
  expect(published.body.version).toBe(version);
  return published.body as { version: number; checksum: string };
}
/** Edit the draft as the policy owner would, and publish it as the next version. */
export async function publishChange(inst: Publishers, model: string, change: 'v2' | 'v3') {
  const current = await editorOf(inst).get(`/decisions/${model}`);
  expectStatus(current, 200);
  const saved = await editorOf(inst).put(`/decisions/${model}`, { model: POLICY_CHANGES[model][change](current.body.model) });
  expectStatus(saved, 200);
  return publishModel(inst, model, change === 'v2' ? 2 : 3);
}

export async function publishScenarioWorkflow(api: Api, template: string) {
  const created = await api.post(`/workflow-templates/${template}/use`);
  expectStatus(created, 201);
  expectStatus(await api.post(`/workflows/${created.body.id}/publish`), 200);
  return created.body.id as string;
}

export async function startCase(api: Api, workflowId: string, inputs: Record<string, unknown>) {
  const started = await api.post(`/workflows/${workflowId}/executions`, { inputs });
  expectStatus(started, 202);
  return started.body.caseId as string;
}

/** What a decision step gave, without what it says about itself. */
export const stepResult = (kase: any, step: string) => kase.calculations.find((c: any) => c.step === step)?.values as Record<string, unknown> | undefined;

/** Pick the expected decisions a step takes (the final step takes fewer). */
export const pick = (expected: Record<string, unknown>, keys: string[]) => Object.fromEntries(keys.filter((k) => k in expected).map((k) => [k, expected[k]]));

export const decisionsOf = async (api: Api, caseId: string) => {
  const res = await api.get(`/decision-evaluations/cases/${caseId}`);
  expectStatus(res, 200);
  return res.body as { pins: Record<string, { version: number; checksum: string; via: string }>; decisions: any[] };
};

/** Members the scenarios need. */
export const MEMBERS = { designer: 'flow_designer', analyst: 'reviewer', lead1: 'senior_reviewer', lead2: 'senior_reviewer', mlro: 'compliance_officer', rm: 'relationship_manager', systems: 'integration_manager' };

/** Approve the open review of a case, by whoever it is routed to (two seniors when four eyes are needed). */
export async function approveReview(inst: Institution, caseId: string) {
  const task = await openTask(inst, caseId);
  const approvers = { reviewer: ['analyst'], senior_reviewer: ['lead1', 'lead2'], compliance_officer: ['mlro'] }[task.queue?.role as string];
  expect(approvers, `who approves a task of ${task.queue?.role}`).toBeTruthy();
  for (const who of approvers!) {
    const decided = await Api.as(inst.members[who]).post(`/tasks/${task.id}/decision`, { decision: 'approve', reason: 'Within policy' });
    expectStatus(decided, 200);
    if (decided.body.status !== 'pending_second_approval') return;
  }
}
export async function openTask(inst: Institution, caseId: string, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  for (; ;) {
    const res = await inst.bank.adminApi.get('/tasks?view=all').catch(() => null);
    const task = res?.status === 200 ? (res.body as any[]).find((t) => t.caseId === caseId && t.status !== 'completed') : null;
    if (task) return task;
    if (Date.now() > deadline) throw new Error(`no open task for case ${caseId}`);
    await new Promise((r) => setTimeout(r, 300));
  }
}

// --- killing the worker ------------------------------------------------------------------------------------------------------

const FAULT_DIR = process.env.E2E_FAULT_DIR ?? join(import.meta.dirname, '../../../.data/faults');

/** Where the worker can be made to die (apps/core/src/engine/faults.ts). */
export type FaultPoint =
  /** Decided, nothing written down yet. */
  | 'decision.evaluated'
  /** Written down, but Restate does not know the answer: the step will run again. */
  | 'decision.recorded'
  /** Journaled: the rest of the case goes on from the journal. */
  | 'decision.journaled';

export function armFault(point: FaultPoint, tenantId: string, stepId: string) {
  mkdirSync(FAULT_DIR, { recursive: true });
  writeFileSync(join(FAULT_DIR, `${point}__${tenantId}_${stepId}`), '');
}
export const faultsLeft = (tenantId: string) => (existsSync(FAULT_DIR) ? readdirSync(FAULT_DIR).filter((f) => f.includes(tenantId)) : []);
export function clearFaults(tenantId: string) { for (const f of faultsLeft(tenantId)) unlinkSync(join(FAULT_DIR, f)); }

const apiPort = () => new URL(env.apiUrl).port || '80';

/** Process ids listening on the API's port. */
export function workerPid(): number | null {
  try {
    const out = execSync(`ss -ltnpH 'sport = :${apiPort()}' 2>/dev/null || true`, { encoding: 'utf8' });
    const m = /pid=(\d+)/.exec(out);
    if (m) return Number(m[1]);
    const lsof = execSync(`lsof -tiTCP:${apiPort()} -sTCP:LISTEN 2>/dev/null || true`, { encoding: 'utf8' }).trim().split('\n')[0];
    return lsof ? Number(lsof) : null;
  } catch { return null; }
}

export async function waitForWorker(previous: number | null, timeoutMs = 90_000): Promise<number> {
  const deadline = Date.now() + timeoutMs;
  for (; ;) {
    const pid = workerPid();
    if (pid && pid !== previous) {
      const ok = await fetch(new URL('/health', env.apiUrl)).then((r) => r.ok, () => false);
      if (ok) return pid;
    }
    if (Date.now() > deadline) throw new Error(`the API did not come back within ${timeoutMs / 1000} s (is the stack supervisor running?)`);
    await new Promise((r) => setTimeout(r, 400));
  }
}

/** `kill -9` the API, which is the workflow worker; the stack's supervisor starts another one. */
export async function killWorker(whileDown?: () => Promise<number>): Promise<{ killed: number; started: number; atKill: number | null }> {
  const pid = workerPid();
  if (!pid) throw new Error('no process listens on the API port');
  process.kill(pid, 'SIGKILL');
  const atKill = whileDown ? await whileDown() : null;
  return { killed: pid, started: await waitForWorker(pid), atKill };
}

/**
 * The stack's supervisor gives up on a service that keeps dying: ask it for a clean restart, which starts its count
 * again, before a test that kills the worker several times.
 */
export async function refreshRestartBudget() {
  const before = workerPid();
  execSync('bun scripts/stack.ts restart api', { cwd: join(import.meta.dirname, '../../..'), stdio: 'ignore', timeout: 60_000 });
  await waitForWorker(before);
}
