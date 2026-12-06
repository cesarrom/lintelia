import { Inject, Injectable } from '@nestjs/common';
import * as restate from '@restatedev/restate-sdk/fetch';
import { CASE_REPOSITORY } from '../engine/engine.client';
import type { CaseRepository } from '../engine/case-repository';
import type { DecisionOutcome } from '../engine/components/types';
import { casePins, pinKey, pinMode } from './pins';
import { compileVersion, DecisionStore, DivergedDecisionError, TamperedDecisionError } from './store';
import { stepDecisions } from './steps';

/** The engine's side of decisions: finds the version a case is pinned to and takes the decision. */
@Injectable()
export class DecisionRuntime {
  constructor(@Inject(CASE_REPOSITORY) private readonly repository: CaseRepository, @Inject(DecisionStore) private readonly store: DecisionStore) { }

  async decide(input: { tenantId: string; caseId: string; stepId: string; label: string; config: Record<string, any>; inputs: Record<string, unknown> }): Promise<DecisionOutcome> {
    const { tenantId, caseId } = input;
    const failure = (code: string, message: string): DecisionOutcome => ({ evaluationId: null, model: null, results: null, error: { code, message }, rules: [] });
    const key = String(input.config.model ?? '');
    const kase = await this.repository.getCase(tenantId, caseId);
    if (!kase) throw new restate.TerminalError('Case not found');
    const name = pinKey(key, pinMode(input.config));
    let pin = kase.decisionPins[name];
    if (!pin) {
      // A case from before decisions were pinned: from now on it keeps this version.
      const pins = await casePins(this.repository.db(tenantId), kase.workflowId, kase.workflowVersion, kase.parentCaseId);
      pin = pins[name];
      if (pin) await this.repository.updateCase(tenantId, caseId, { decisionPins: { ...kase.decisionPins, [name]: pin } });
    }
    const model = await this.store.modelByKey(tenantId, key);
    if (!model) return failure('unknown_model', `there is no decision model "${key}"`);
    if (!pin) return failure('not_published', `"${model.name}" has no published version`);
    const version = await this.store.version(tenantId, model.id, pin.version);
    try {
      if (!version) throw new DivergedDecisionError(`Version ${pin.version} of "${model.name}" is missing`);
      const decisions = stepDecisions(compileVersion(version), input.config);
      return await this.store.decideForCase({
        tenantId, caseId, stepId: input.stepId, label: input.label, modelKey: key, version: pin.version, checksum: pin.checksum, decisions,
        // JSON, as it is written down: what decides is what the log holds.
        inputs: JSON.parse(JSON.stringify(input.inputs ?? {})),
      });
    } catch (error) {
      // Never retried, never papered over: the case stops and an administrator looks at it.
      if (error instanceof DivergedDecisionError || error instanceof TamperedDecisionError) throw new restate.TerminalError(error.message);
      throw error;
    }
  }
}
