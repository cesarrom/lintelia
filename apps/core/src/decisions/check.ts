import { checkModel, compileModel, conductProblems, type DecisionModel, type Problem } from '@repo/dmn';

/** Everything publishing checks: the model, its tables, its examples (packages/dmn), and how the law lets it be used. */
export function checkForPublishing(model: DecisionModel) {
  const check = checkModel(model);
  const conduct = conductProblems(compileModel(model));
  const problems: Problem[] = [...check.problems, ...conduct];
  return { ...check, problems, conduct, publishable: !problems.some((p) => p.severity === 'error') };
}
export type PublishCheck = ReturnType<typeof checkForPublishing>;

/** What the checks found, kept with what was published. */
export function publishReport(model: DecisionModel, check: PublishCheck) {
  return {
    warnings: check.problems.filter((p) => p.severity === 'warning').map((p) => p.message), tests: check.tests.length,
    tables: check.tables.map((t) => ({ table: t.label, hitPolicy: t.hitPolicy, rules: t.rules, gaps: t.gaps.length, overlaps: t.overlaps.length, exact: t.exact })),
    acceptedGaps: acceptedGaps(model), use: model.conduct?.use ?? null,
    permittedUses: check.conduct.filter((p) => p.severity === 'warning').map((p) => p.message),
  };
}

function acceptedGaps(model: DecisionModel) {
  const out: Array<{ table: string; reason: string }> = [];
  const visit = (owner: string, logic: DecisionModel['decisions'][number]['logic']) => {
    if (logic.kind === 'table' && logic.acceptGaps) out.push({ table: owner, reason: logic.acceptGaps.reason });
    if (logic.kind === 'context') { logic.entries.forEach((e) => visit(`${owner} → ${e.name}`, e.logic)); if (logic.result) visit(owner, logic.result); }
  };
  for (const d of model.decisions) visit(d.name, d.logic);
  for (const k of model.knowledge) visit(k.name, k.logic);
  return out;
}
