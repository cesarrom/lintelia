/** FEEL syntax tree. Every node knows where it came from (messages, editor). */
export interface Base { start: number; end: number }

export type BinaryOperator = '+' | '-' | '*' | '/' | '**';
export type ComparisonOperator = '=' | '!=' | '<' | '<=' | '>' | '>=';

export type Expr = Base & (
  | { type: 'number'; text: string }
  | { type: 'string'; value: string }
  | { type: 'boolean'; value: boolean }
  | { type: 'null' }
  | { type: 'temporal'; text: string }
  | { type: 'name'; name: string; /** Not a known variable or function where it is used. */ unknown?: boolean }
  /** `?`: the value under test. */
  | { type: 'input' }
  | { type: 'list'; items: Expr[] }
  | { type: 'context'; entries: Array<{ key: string; value: Expr }> }
  | { type: 'range'; startIncluded: boolean; from: Expr | null; to: Expr | null; endIncluded: boolean }
  | { type: 'negate'; operand: Expr }
  | { type: 'binary'; op: BinaryOperator; left: Expr; right: Expr }
  | { type: 'compare'; op: ComparisonOperator; left: Expr; right: Expr }
  | { type: 'and' | 'or'; left: Expr; right: Expr }
  | { type: 'between'; value: Expr; low: Expr; high: Expr }
  | { type: 'in'; value: Expr; tests: Test[] }
  | { type: 'if'; condition: Expr; then: Expr; else: Expr }
  | { type: 'for'; iterators: Iterator[]; body: Expr }
  | { type: 'quantified'; quantifier: 'some' | 'every'; iterators: Iterator[]; condition: Expr }
  | { type: 'function'; params: Array<{ name: string; type: TypeExpr | null }>; body: Expr }
  | { type: 'call'; fn: Expr; args: Expr[]; names: string[] | null }
  | { type: 'path'; base: Expr; name: string }
  | { type: 'filter'; base: Expr; condition: Expr }
  | { type: 'instance'; value: Expr; of: TypeExpr }
);

export interface Iterator { name: string; from: Expr; to: Expr | null }

export type Test = Base & (
  /** `< 10`, `>= x`, `= y`… against the value under test. */
  | { type: 'op'; op: ComparisonOperator; operand: Expr }
  /** A value, a list, a range, or a condition on `?`. */
  | { type: 'expr'; expr: Expr; usesInput: boolean }
);

export interface UnaryTests { any: boolean; negated: boolean; tests: Test[]; source: string }

export type TypeExpr =
  | { kind: 'named'; name: string }
  | { kind: 'list' | 'range'; of: TypeExpr }
  | { kind: 'context'; members: Array<{ name: string; type: TypeExpr }> }
  | { kind: 'function'; params: TypeExpr[]; result: TypeExpr };

/** Visit every expression below (and including) a node. */
export function walk(node: Expr, visit: (node: Expr) => void): void {
  visit(node);
  const go = (n: Expr | null | undefined) => { if (n) walk(n, visit); };
  switch (node.type) {
    case 'list': node.items.forEach(go); break;
    case 'context': node.entries.forEach((e) => go(e.value)); break;
    case 'range': go(node.from); go(node.to); break;
    case 'negate': go(node.operand); break;
    case 'binary': case 'compare': case 'and': case 'or': go(node.left); go(node.right); break;
    case 'between': go(node.value); go(node.low); go(node.high); break;
    case 'in': go(node.value); node.tests.forEach((t) => walkTest(t, visit)); break;
    case 'if': go(node.condition); go(node.then); go(node.else); break;
    case 'for': node.iterators.forEach((i) => { go(i.from); go(i.to); }); go(node.body); break;
    case 'quantified': node.iterators.forEach((i) => { go(i.from); go(i.to); }); go(node.condition); break;
    case 'function': go(node.body); break;
    case 'call': go(node.fn); node.args.forEach(go); break;
    case 'path': go(node.base); break;
    case 'filter': go(node.base); go(node.condition); break;
    case 'instance': go(node.value); break;
    default: break;
  }
}
export function walkTest(test: Test, visit: (node: Expr) => void) { walk(test.type === 'op' ? test.operand : test.expr, visit); }
