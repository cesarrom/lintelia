import { decisionScenarioTests } from '../../support/decision-scenario-tests';
import { SCENARIOS } from '../../support/decisions';

decisionScenarioTests(SCENARIOS.find((s) => s.model === 'loan-underwriting')!);
