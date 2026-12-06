import * as restate from '@restatedev/restate-sdk/fetch';
import { get } from 'lodash';
import { resolveConfig } from '../expressions';
import { faultPoint } from '../faults';
import type { EngineComponent } from './types';

/**
 * Takes decisions of a published decision model (DMN; docs/plans/18). The inputs are resolved once and journaled; the
 * version is the one the case is pinned to; the decision, its inputs and the rules that applied are written down.
 * Results: `steps.<id>.<Decision>` (`{{steps.underwrite.Outcome}}`, in JSONata with backticks when the name has
 * spaces), plus `steps.<id>._decision` (model, version, rules).
 */
const decision: EngineComponent = {
  definition: {
    type: 'decision', version: 1, title: 'DMN decision', description: 'A business rule task: takes a decision with a published DMN model (decision tables), always the same answer for the same inputs, with the version the case is pinned to.',
    icon: 'Table2', category: 'rules', kind: 'automatic', source: { kind: 'builtin' },
    configSchema: {
      type: 'object', required: ['model'],
      properties: {
        model: { type: 'string', title: 'Decision model', 'x-widget': 'decisionModel' },
        decisions: { type: 'array', title: 'Decisions', items: { type: 'string' }, description: 'which decisions to take (empty: those the model is for)', 'x-widget': 'decisionNames' },
        inputs: { type: 'object', title: 'Inputs', description: 'input of the model → value of the case, e.g. Requested Amount → = input.amount', additionalProperties: true, 'x-widget': 'decisionInputs' },
        version: {
          type: ['string', 'integer'], title: 'Version', default: 'case', 'x-widget': 'decisionVersion',
          description: 'case: the version published when the case starts (the case keeps it); publish: the one published when this workflow is; or a number',
        },
        branchOn: { type: 'string', title: 'Branch on', description: 'a decision (or decision.member) whose value picks the branch', 'x-widget': 'decisionPath' },
        outcomes: {
          type: 'array', title: 'Outcomes', description: 'one branch per value', 'x-widget': 'decisionOutcomes',
          items: { type: 'object', required: ['key'], properties: { key: { type: 'string', title: 'Value' }, label: { type: 'string', title: 'Label' } } },
        },
      },
    },
    defaults: { model: '', inputs: {}, version: 'case' },
    summary: 'Decides with {{model}}',
    events: { static: ['failed', 'no_match'], fromConfig: 'outcomes', defaults: ['done'] },
    outputSchema: { type: 'object', additionalProperties: true },
  },
  // Everything but the inputs names things: only they are expressions.
  resolveConfig: false,
  validate: (config) => {
    const errors: string[] = [];
    if (!config.model) errors.push('choose a decision model');
    const v = config.version;
    if (v !== undefined && v !== '' && v !== 'case' && v !== 'publish' && !/^[1-9]\d*$/.test(String(v))) errors.push('version is "case", "publish" or a number');
    const keys = Array.isArray(config.outcomes) ? config.outcomes.map((o: any) => o?.key) : [];
    if (new Set(keys).size !== keys.length) errors.push('two outcomes have the same value');
    return errors;
  },
  async execute({ ctx, step, label, vars, tenantId, caseId, deps }) {
    if (!deps.services.decide) throw new restate.TerminalError('Decisions are not available');
    const config = step.config ?? {};
    const inputs = await ctx.run(`inputs-${label}`, () => resolveConfig(config.inputs ?? {}, vars)) as Record<string, unknown>;
    const outcome = await ctx.run(`decide-${label}`, () => deps.services.decide!({ tenantId, caseId, stepId: step.id, label, config, inputs }));
    faultPoint('decision.journaled', `${tenantId}_${step.id}`);
    const about = { model: outcome.model, evaluation: outcome.evaluationId, rules: outcome.rules };
    const connected = (event: string) => step.events.some((e) => e.name === event && e.next.length > 0);
    if (outcome.error) {
      // Without a branch for it, a decision that cannot be taken stops the case where people see it.
      if (!connected('failed')) throw new restate.TerminalError(`The decision "${step.name}" could not be taken: ${outcome.error.message}`);
      return { event: 'failed', output: { error: outcome.error, _decision: about } };
    }
    const output = { ...outcome.results, _decision: about };
    const outcomes: string[] = Array.isArray(config.outcomes) ? config.outcomes.map((o: any) => String(o?.key ?? '')).filter(Boolean) : [];
    if (!config.branchOn || !outcomes.length) return { event: 'done', output };
    const results = outcome.results ?? {};
    const path = String(config.branchOn);
    const value = path in results ? results[path] : get(results, [path.slice(0, path.lastIndexOf('.')).trim(), path.slice(path.lastIndexOf('.') + 1).trim()]);
    const text = value === null || value === undefined ? null : String(value);
    if (text !== null && outcomes.includes(text) && connected(text)) return { event: text, output };
    if (connected('no_match')) return { event: 'no_match', output };
    throw new restate.TerminalError(`The decision "${step.name}" gave ${text === null ? 'no result' : `"${text}"`} for ${path}, which has no branch`);
  },
};

export const DECISION_COMPONENTS: EngineComponent[] = [decision];
