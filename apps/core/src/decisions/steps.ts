import { and, eq, inArray } from 'drizzle-orm';
import { evaluateTests, findDecision, fromJson, requiredInputs, Runtime, Scope, toJson, topDecisions, type CompiledModel } from '@repo/dmn';
import type { TenantDatabase } from '../clients/database.client';
import { decisionModels, decisionVersions, sysWorkflows, workflowVersions } from '../entities';
import { parseDefinition, type StepDefinition } from '../engine/definition';
import { compileVersion } from './store';
import { decisionSteps, pinMode } from './pins';

/** Decisions a step takes: those named, else those the model is for. */
export const stepDecisions = (compiled: CompiledModel, config: Record<string, any>): string[] =>
  (Array.isArray(config.decisions) && config.decisions.length ? config.decisions.map(String) : topDecisions(compiled).map((id) => compiled.decisions.get(id)!.name));

/** Values a decision can answer, when its model says so (output values of its table, or of one of its members). */
export function possibleValues(compiled: CompiledModel, path: string): unknown[] | null {
  const [name, member] = splitPath(compiled, path);
  const id = findDecision(compiled, name);
  const decision = id ? compiled.decisions.get(id)! : null;
  const logic = decision?.logic;
  if (!member && logic?.kind !== 'table' && decision?.type.base === 'boolean') return [true, false];
  if (logic?.kind !== 'table') return null;
  const single = !member && logic.outputs.length === 1;
  const output = single ? logic.outputs[0] : logic.outputs.find((o) => o.name === member);
  if (!output) return null;
  if (output.allowed) return output.allowed.map(toJson);
  return output.type.base === 'boolean' ? [true, false] : null;
}

/** `Authority.role`: a decision and a member of its result (decision names may hold dots). */
export function splitPath(compiled: CompiledModel, path: string): [string, string | null] {
  if (findDecision(compiled, path)) return [path, null];
  const dot = path.lastIndexOf('.');
  return dot > 0 ? [path.slice(0, dot).trim(), path.slice(dot + 1).trim()] : [path, null];
}

/** What is wrong with a step's use of a version of a model (empty: nothing). */
export function stepErrors(compiled: CompiledModel, step: StepDefinition): string[] {
  const config = step.config ?? {};
  const errors: string[] = [];
  const wanted = stepDecisions(compiled, config);
  const ids: string[] = [];
  for (const name of wanted) {
    const id = findDecision(compiled, name);
    if (id) ids.push(id); else errors.push(`the model has no decision "${name}"`);
  }
  const mapped = config.inputs && typeof config.inputs === 'object' ? Object.keys(config.inputs) : [];
  const known = new Map(compiled.model.inputs.map((i) => [i.name, i]));
  for (const name of mapped) if (!known.has(name)) errors.push(`the model has no input "${name}"`);
  for (const id of requiredInputs(compiled, ids)) {
    const input = compiled.inputs.get(id)!;
    const value = config.inputs?.[input.name];
    if (!input.data.optional && (value === undefined || value === null || value === '')) errors.push(`the input "${input.name}" is not given`);
  }
  // A literal value (no expression) can be checked now.
  for (const name of mapped) {
    const input = known.get(name);
    const value = config.inputs[name];
    const compiledInput = input ? compiled.inputs.get(input.id) : null;
    if (compiledInput?.allowed && typeof value === 'string' && value && !value.trim().startsWith('=') && !value.includes('{{') && compiledInput.type.base === 'string'
      && !evaluateTests(compiledInput.allowed, fromJson(value), Scope.of({}), new Runtime())) errors.push(`the input "${name}" does not allow "${value}"`);
  }
  const outcomes: string[] = Array.isArray(config.outcomes) ? config.outcomes.map((o: any) => String(o?.key ?? '')).filter(Boolean) : [];
  if (outcomes.length && !config.branchOn) errors.push('say which decision the outcomes are about (branch on)');
  if (config.branchOn) {
    const [name, member] = splitPath(compiled, String(config.branchOn));
    if (!findDecision(compiled, name)) errors.push(`branch on: the model has no decision "${name}"`);
    else if (!wanted.some((w) => findDecision(compiled, w) === findDecision(compiled, name))) errors.push(`branch on: the step does not take the decision "${name}"`);
    if (!outcomes.length) errors.push('branch on: list the outcomes');
    const values = possibleValues(compiled, member ? `${name}.${member}` : name)?.map(String);
    if (values) {
      const connected = (event: string) => step.events.some((e) => e.name === event && e.next.length);
      for (const o of outcomes) if (!values.includes(o)) errors.push(`the outcome "${o}" never happens (${config.branchOn} is one of: ${values.join(', ')})`);
      for (const v of values) {
        const listed = outcomes.includes(v);
        if (listed ? !connected(v) : !connected('no_match')) errors.push(`nothing happens when ${config.branchOn} is "${v}": connect that branch${listed ? '' : ', or "no_match"'}`);
      }
    }
  }
  return errors;
}

/** Errors of the decision steps of a workflow against the published models. */
export async function workflowDecisionErrors(db: TenantDatabase, steps: StepDefinition[]): Promise<string[]> {
  const errors: string[] = [];
  for (const step of decisionSteps(steps)) {
    const key: string = step.config.model;
    const say = (message: string) => errors.push(`Decision "${step.name}": ${message}`);
    const [model] = await db.select().from(decisionModels).where(eq(decisionModels.key, key)).limit(1);
    if (!model) { say(`there is no decision model "${key}"`); continue; }
    const mode = pinMode(step.config);
    const [version] = await db.select().from(decisionVersions).where(and(eq(decisionVersions.modelId, model.id), typeof mode === 'number' ? eq(decisionVersions.version, mode) : eq(decisionVersions.status, 'active'))).limit(1);
    if (!version) { say(typeof mode === 'number' ? `"${model.name}" has no version ${mode}` : `"${model.name}" is not published`); continue; }
    for (const e of stepErrors(compileVersion(version), step)) say(e);
  }
  return errors;
}

/** Published workflows that take decisions with a model, with the steps that do. */
export async function workflowsUsing(db: TenantDatabase, key: string) {
  const rows = await db.select({ id: workflowVersions.workflowId, version: workflowVersions.version, yaml: workflowVersions.yaml, name: sysWorkflows.name }).from(workflowVersions)
    .innerJoin(sysWorkflows, eq(sysWorkflows.id, workflowVersions.workflowId)).where(inArray(workflowVersions.status, ['active']));
  return rows.flatMap((row) => {
    const steps = decisionSteps(parseDefinition(row.yaml).steps).filter((s) => s.config.model === key);
    return steps.length ? [{ id: row.id, name: row.name, version: row.version, steps }] : [];
  });
}
