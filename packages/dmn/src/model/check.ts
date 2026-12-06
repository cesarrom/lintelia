import { analyzeModel, type TableAnalysis } from '../analysis/analyze';
import { normalizeName } from '../feel/lexer';
import { compileModel, type CompiledModel } from './compile';
import { DecisionError, evaluateModel, type DecisionTrace } from './evaluate';
import type { DecisionModel, Problem } from './schema';

export interface TestResult {
  id: string;
  name: string;
  passed: boolean;
  /** Expected and actual results of the decisions that differ. */
  differences: Array<{ decision: string; expected: unknown; actual: unknown }>;
  error?: { code: string; message: string };
  trace: DecisionTrace[];
}
export interface ModelCheck { problems: Problem[]; tables: TableAnalysis[]; tests: TestResult[]; publishable: boolean }

/** JSON equality that ignores the order of keys. */
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => sameJson(v, b[i]));
  const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>];
  const keys = Object.keys(x);
  return keys.length === Object.keys(y).length && keys.every((k) => Object.prototype.hasOwnProperty.call(y, k) && sameJson(x[k], y[k]));
}

/**
 * Run the model's examples. An expected result written `{ "error": "<code>" }` asks for that error (a missing input, two
 * rules at once…).
 */
export function runTests(compiled: CompiledModel): TestResult[] {
  return compiled.model.tests.map((test) => {
    const base = { id: test.id, name: test.name };
    const wanted = Object.entries(test.expected);
    const expectsError = wanted.find(([, v]) => v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 1 && typeof (v as { error?: unknown }).error === 'string');
    try {
      const evaluation = evaluateModel(compiled, test.inputs, { decisions: wanted.map(([d]) => d) });
      if (expectsError) return { ...base, passed: false, differences: [{ decision: expectsError[0], expected: expectsError[1], actual: evaluation.results[normalizeName(expectsError[0])] }], trace: evaluation.trace };
      const differences = wanted.map(([decision, expected]) => ({ decision, expected, actual: evaluation.results[normalizeName(decision)] ?? null })).filter((d) => !sameJson(d.expected, d.actual));
      return { ...base, passed: differences.length === 0, differences, trace: evaluation.trace };
    } catch (error) {
      if (!(error instanceof DecisionError)) throw error;
      const passed = !!expectsError && (expectsError[1] as { error: string }).error === error.code;
      return { ...base, passed, differences: [], error: { code: error.code, message: error.message }, trace: [] };
    }
  });
}

/** Everything publishing checks: the model, its tables (gaps, overlaps), its examples. */
export function checkModel(model: DecisionModel): ModelCheck & { compiled: CompiledModel } {
  const compiled = compileModel(model);
  const analysis = analyzeModel(compiled);
  const problems = [...compiled.problems, ...analysis.problems];
  const tests = problems.some((p) => p.severity === 'error' && !['gap', 'overlap'].includes(p.code)) ? [] : runTests(compiled);
  for (const t of tests) {
    if (!t.passed) problems.push({ severity: 'error', code: 'test', message: `Test "${t.name}" fails: ${t.error?.message ?? t.differences.map((d) => `${d.decision} is ${JSON.stringify(d.actual)}, expected ${JSON.stringify(d.expected)}`).join('; ')}` });
  }
  return { compiled, problems, tables: analysis.tables, tests, publishable: !problems.some((p) => p.severity === 'error') };
}
