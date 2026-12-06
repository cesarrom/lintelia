import { and, eq, inArray } from 'drizzle-orm';
import type { TenantDatabase } from '../clients/database.client';
import { cases, decisionModels, decisionVersions, workflowVersions, type DecisionPins } from '../entities';
import { parseDefinition, type StepDefinition } from '../engine/definition';

/**
 * Which version of each decision model a case decides with (docs/plans/18 §5):
 *  - `version: case` (default): the version published when the case was created;
 *  - `version: publish`: the version published when the workflow was;
 *  - `version: 3`: that one.
 * Sub-workflows and functions follow their parent case: one application is decided by one set of rules.
 */
export type PinMode = 'case' | 'publish' | number;

export const pinMode = (config: Record<string, unknown> | undefined): PinMode => {
  const v = config?.version;
  if (v === 'publish') return 'publish';
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : NaN;
  return Number.isInteger(n) && n > 0 ? n : 'case';
};
/** Steps with different bindings of the same model are different pins. */
export const pinKey = (modelKey: string, mode: PinMode) => (mode === 'case' ? modelKey : `${modelKey}@${mode}`);

export const decisionSteps = (steps: StepDefinition[]) => steps.filter((s) => s.type === 'decision' && typeof s.config?.model === 'string' && s.config.model);

type Version = { version: number; checksum: string };

async function versionsOf(db: TenantDatabase, keys: string[]) {
  if (!keys.length) return [];
  return db.select({ key: decisionModels.key, version: decisionVersions.version, checksum: decisionVersions.checksum, status: decisionVersions.status }).from(decisionVersions)
    .innerJoin(decisionModels, eq(decisionModels.id, decisionVersions.modelId)).where(inArray(decisionModels.key, [...new Set(keys)]));
}

/** Versions a workflow version is bound to when it is published (`version: publish` steps). */
export async function publishPins(db: TenantDatabase, yaml: string): Promise<Record<string, Version> | null> {
  const steps = decisionSteps(parseDefinition(yaml).steps).filter((s) => pinMode(s.config) === 'publish');
  if (!steps.length) return null;
  const versions = await versionsOf(db, steps.map((s) => s.config.model));
  const pins: Record<string, Version> = {};
  for (const s of steps) {
    const active = versions.filter((v) => v.key === s.config.model && v.status === 'active').sort((a, b) => b.version - a.version)[0];
    if (active) pins[s.config.model] = { version: active.version, checksum: active.checksum };
  }
  return pins;
}

/** Versions a new case decides with. Models without a published version are left out (the step says so). */
export async function casePins(db: TenantDatabase, workflowId: string, workflowVersion: number, parentCaseId?: string | null): Promise<DecisionPins> {
  const [workflow] = await db.select({ yaml: workflowVersions.yaml, pins: workflowVersions.decisionPins }).from(workflowVersions)
    .where(and(eq(workflowVersions.workflowId, workflowId), eq(workflowVersions.version, workflowVersion))).limit(1);
  if (!workflow) return {};
  const steps = decisionSteps(parseDefinition(workflow.yaml).steps);
  const [parent] = parentCaseId ? await db.select({ pins: cases.decisionPins }).from(cases).where(eq(cases.id, parentCaseId)).limit(1) : [];
  // A child keeps its parent's pins, even for models only its own children use.
  const pins: DecisionPins = Object.fromEntries(Object.entries(parent?.pins ?? {}).map(([k, p]) => [k, { ...p, via: 'parent' as const }]));
  if (!steps.length) return pins;
  const versions = await versionsOf(db, steps.map((s) => s.config.model));
  for (const s of steps) {
    const key: string = s.config.model;
    const mode = pinMode(s.config);
    const pin = pinKey(key, mode);
    if (pins[pin]) continue;
    const mine = versions.filter((v) => v.key === key);
    if (mode === 'case') {
      const active = mine.filter((v) => v.status === 'active').sort((a, b) => b.version - a.version)[0];
      if (active) pins[pin] = { version: active.version, checksum: active.checksum, via: 'start' };
    } else if (mode === 'publish') {
      const bound = workflow.pins?.[key];
      if (bound) pins[pin] = { ...bound, via: 'publish' };
    } else {
      const fixed = mine.find((v) => v.version === mode);
      if (fixed) pins[pin] = { version: fixed.version, checksum: fixed.checksum, via: 'fixed' };
    }
  }
  return pins;
}
