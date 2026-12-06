import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkModel, decisionModelSchema, evaluateModel, exportDmn, importDmn, type DecisionModel } from '@repo/dmn';
import { DECISION_TEMPLATES } from '../src/decisions/templates';
import { POLICY_CHANGES } from '../../e2e/fixtures/decisions/changes';

/**
 * The decision scenarios without the stack: 30 vectors per scenario, three versions of each policy, expected results
 * computed by an independent program (apps/e2e/fixtures/decisions/oracle.py).
 */
const fixture = (id: string) => JSON.parse(readFileSync(join(import.meta.dir, `../../e2e/fixtures/decisions/${id}.vectors.json`), 'utf8')) as { vectors: Array<{ name: string; inputs: Record<string, unknown>; expected: Record<'v1' | 'v2' | 'v3', Record<string, unknown>> }> };

for (const template of DECISION_TEMPLATES) {
  const v1 = decisionModelSchema.parse(template.model);
  const v2 = decisionModelSchema.parse(POLICY_CHANGES[template.id].v2(v1));
  const v3 = decisionModelSchema.parse(POLICY_CHANGES[template.id].v3(v2));
  const models: Record<'v1' | 'v2' | 'v3', DecisionModel> = { v1, v2, v3 };
  const { vectors } = fixture(template.id);

  describe(template.name, () => {
    test('every version can be published: no gap nor overlap its hit policies forbid, its examples pass', () => {
      for (const [version, m] of Object.entries(models)) expect(checkModel(m).problems.filter((p) => p.severity === 'error'), version).toEqual([]);
    });
    for (const version of ['v1', 'v2', 'v3'] as const) {
      test(`${version}: the 30 vectors give the results of the policy`, () => {
        const { compiled } = checkModel(models[version]);
        expect(vectors).toHaveLength(30);
        for (const v of vectors) expect({ vector: v.name, ...evaluateModel(compiled, v.inputs, { decisions: Object.keys(v.expected[version]) }).results }).toEqual({ vector: v.name, ...v.expected[version] });
      });
    }
    test('the same inputs give the same result and the same trace, compiled once or every time, in any order', () => {
      const { compiled } = checkModel(v1);
      const first = new Map(vectors.map((v) => [v.name, JSON.stringify(evaluateModel(compiled, v.inputs))]));
      for (let round = 0; round < 10; round++) {
        const fresh = checkModel(JSON.parse(JSON.stringify(v1))).compiled;
        for (const v of round % 2 ? vectors : [...vectors].reverse()) {
          // The order of the keys of a payload means nothing.
          const shuffled = Object.fromEntries(Object.entries(v.inputs).reverse());
          expect(JSON.stringify(evaluateModel(round < 5 ? compiled : fresh, shuffled))).toBe(first.get(v.name)!);
        }
      }
    });
    test('as DMN XML and back it decides the same', () => {
      const back = importDmn(exportDmn(v3));
      expect(back.warnings).toEqual([]);
      const { compiled, problems } = checkModel(back.model);
      expect(problems.filter((p) => p.severity === 'error')).toEqual([]);
      for (const v of vectors) expect(evaluateModel(compiled, v.inputs, { decisions: Object.keys(v.expected.v3) }).results).toEqual(v.expected.v3);
    });
  });
}
