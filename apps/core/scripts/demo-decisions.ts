/**
 * Demo Bank's decision flows, through the API as its people would: the three decision models (underwriting, customer
 * risk, card disputes) published, the workflows that decide with them, and a few cases of each. A second version of the
 * underwriting policy is published after the first loans: they keep deciding by version 1.
 *
 *   bun run demo:decisions        (the stack runs it; what exists is left alone)
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { POLICY_CHANGES } from '../../e2e/fixtures/decisions/changes';

const API = process.env.API_URL ?? 'http://localhost:8000';
const TENANT = process.env.DEMO_TENANT ?? 'demo-bank';
const PASSWORD = process.env.SEED_PASSWORD || 'lintelia-dev-password';

async function api<T = any>(token: string | null, method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    method, headers: { 'Content-Type': 'application/json', 'X-Tenant': TENANT, ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path} → ${response.status}: ${text.slice(0, 300)}`);
  return (text ? JSON.parse(text) : null) as T;
}
const signIn = async (email: string) => (await api<{ token: string }>(null, 'POST', '/auth/login', { email, password: PASSWORD })).token;
const vectors = (id: string) => (JSON.parse(readFileSync(join(import.meta.dir, `../../e2e/fixtures/decisions/${id}.vectors.json`), 'utf8')) as { vectors: Array<{ name: string; inputs: Record<string, any> }> }).vectors;

const FLOWS: Array<{ model: string; workflow: string; name: string; pick: string[]; inputs: (i: Record<string, any>, n: number) => Record<string, unknown> }> = [
  {
    model: 'loan-underwriting', workflow: 'loan-decision', name: 'Personal loan (decision tables)', pick: ['good salary, good score', 'thin file', 'largest loan, preferred customer', 'score 559: declined for the factors of the report'],
    inputs: (i, n) => ({ fullName: ['Grace Hopper', 'Alan Turing', 'Katherine Johnson', 'Charles Babbage'][n], amount: i['Requested Amount'], termMonths: i['Term Months'], annualIncome: i['Annual Income'], monthlyObligations: i['Monthly Obligations'], creditScore: i['Credit Score'], scoreFactors: i['Score Factors'], incomeSource: i['Income Source'], dateOfBirth: i['Date of Birth'], applicationDate: new Date().toISOString().slice(0, 10) }),
  },
  {
    model: 'customer-risk', workflow: 'customer-risk-rating', name: 'Customer risk rating (decision tables)', pick: ['salaried client', 'company with three layers', 'foreign PEP is high by law', 'sanctions'],
    inputs: (i, n) => ({ customerName: ['Mary Jackson', 'Northwind Trading Ltd', 'A. Minister', 'Listed Person'][n], customerType: i['Customer Type'], countryRisk: i['Country Risk'], pep: i['PEP Status'], sanctions: i['Sanctions Match'], adverseMedia: i['Adverse Media'], products: i.Products, turnover: i['Monthly Turnover'], channel: i.Channel, ownershipLayers: i['Ownership Layers'], onboardingDate: i['Onboarding Date'] }),
  },
  {
    model: 'card-dispute', workflow: 'card-dispute', name: 'Card dispute (decision tables)', pick: ['small duplicate', 'lost card told in 2 business days: $50', 'credit card, not as described', 'new client, repeated, large: investigated and credited'],
    inputs: (i, n) => ({ merchant: ['Streamly', 'Gadget Outlet', 'Garden Furniture Co', 'Far Away Travel'][n], statementDate: i['Statement Date'], disputeDate: i['Dispute Date'], amount: i.Amount, cardType: i['Card Type'], reason: i.Reason, pointOfSale: i['Point Of Sale'], daysToReport: i['Days To Report'], disputesLastYear: i['Disputes Last Year'], accountAge: i['Account Age'] }),
  },
];

const designer = await signIn('designer@demo-bank.test');
const admin = await signIn('admin@demo-bank.test');
const compliance = await signIn('compliance@demo-bank.test');
/** Two people publish a decision: the designer submits it, compliance approves it. */
async function publishDecision(key: string, note: string) {
  const submitted = await api<{ review: { checksum: string } }>(designer, 'POST', `/decisions/${key}/publish`, { note });
  await api(compliance, 'POST', `/decisions/${key}/review/approve`, { checksum: submitted.review.checksum, reason: 'Reviewed against the policy' });
}
const models = await api<Array<{ key: string; activeVersion: number | null }>>(designer, 'GET', '/decisions');
const workflows = await api<Array<{ id: string; name: string; activeVersion: number | null }>>(designer, 'GET', '/workflows');

for (const flow of FLOWS) {
  const model = models.find((m) => m.key === flow.model);
  if (!model) await api(designer, 'POST', `/decisions/templates/${flow.model}/use`);
  if (!model?.activeVersion) { await publishDecision(flow.model, 'First version, from the template'); console.log(`published the decision model "${flow.model}" (v1)`); }
  const existing = workflows.find((w) => w.name === flow.name);
  if (existing?.activeVersion) { console.log(`the workflow "${flow.name}" is there already`); continue; }
  const id = existing?.id ?? (await api<{ id: string }>(designer, 'POST', `/workflow-templates/${flow.workflow}/use`)).id;
  await api(designer, 'POST', `/workflows/${id}/publish`);
  const rows = vectors(flow.model);
  for (const [n, name] of flow.pick.entries()) {
    const v = rows.find((r) => r.name === name);
    if (v) await api(admin, 'POST', `/workflows/${id}/executions`, { inputs: flow.inputs(v.inputs, n) });
  }
  console.log(`published the workflow "${flow.name}" and started ${flow.pick.length} cases`);
  if (flow.model === 'loan-underwriting') {
    const current = await api<{ model: unknown }>(designer, 'GET', `/decisions/${flow.model}`);
    await api(designer, 'PUT', `/decisions/${flow.model}`, { model: POLICY_CHANGES[flow.model].v2(current.model) });
    await publishDecision(flow.model, 'CP-12 revision: affordability limits tightened, thin files at 15.9 %');
    console.log('published version 2 of the underwriting policy: the loans above keep version 1');
  }
}
export {};
