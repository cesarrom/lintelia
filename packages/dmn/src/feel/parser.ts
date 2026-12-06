import type { BinaryOperator, ComparisonOperator, Expr, Iterator, Test, TypeExpr, UnaryTests } from './ast';
import { walk } from './ast';
import { FeelSyntaxError, nameTokens, normalizeName, tokenize, type Token } from './lexer';
import { BUILTIN_NAMES } from './builtins';

/**
 * FEEL parser (DMN 1.5 grammar, S-FEEL included). Names may hold spaces and operators (`Pre-bureau risk`), so parsing
 * needs to know which names exist: the longest known name that matches wins, exactly as the specification says.
 */
export interface ParseScope {
  /** Variables the expression may use. */
  names?: Iterable<string>;
  /** Names of record members (`applicant.Monthly Income`), recognised after a dot and inside filters. */
  members?: Iterable<string>;
}

export interface ParseResult<T> {
  ast: T;
  /** Names used that are neither variables nor functions (with their position). */
  unknown: Array<{ name: string; position: number }>;
  /** Variables used from the given scope. */
  used: string[];
  /** Built-in functions called. */
  functions: string[];
}

const KEYWORDS = new Set(['if', 'then', 'else', 'for', 'in', 'return', 'some', 'every', 'satisfies', 'and', 'or', 'between', 'instance', 'of', 'true', 'false', 'null', 'function', 'external']);
const COMPARISONS = new Set(['=', '!=', '<', '<=', '>', '>=']);
const MEMBERS = ['time offset', 'start included', 'end included'];
const MAX_DEPTH = 150;

interface KnownName { name: string; tokens: string[]; builtin: boolean }

class Names {
  private readonly byFirst = new Map<string, KnownName[]>();
  constructor(readonly parent: Names | null, readonly lenient: boolean = parent?.lenient ?? false) { }
  add(name: string, builtin = false) {
    const canonical = normalizeName(name);
    let tokens: string[];
    try { tokens = nameTokens(canonical); } catch { return this; }
    if (!tokens.length) return this;
    const list = this.byFirst.get(tokens[0]) ?? [];
    list.push({ name: canonical, tokens, builtin });
    this.byFirst.set(tokens[0], list);
    return this;
  }
  *candidates(first: string): Generator<KnownName> {
    yield* this.byFirst.get(first) ?? [];
    if (this.parent) yield* this.parent.candidates(first);
  }
}

const BUILTINS = new Names(null);
for (const name of BUILTIN_NAMES) BUILTINS.add(name, true);

class Parser {
  private readonly tokens: Token[];
  private pos = 0;
  private depth = 0;
  private scope: Names;
  private readonly variables: Set<string>;
  private readonly members: Names;
  private readonly memberList: string[];
  readonly unknown: Array<{ name: string; position: number }> = [];
  readonly used = new Set<string>();
  readonly functions = new Set<string>();

  constructor(private readonly source: string, scope: ParseScope) {
    this.tokens = tokenize(source);
    this.scope = new Names(BUILTINS);
    this.variables = new Set<string>();
    for (const name of scope.names ?? []) { this.scope.add(name); this.variables.add(normalizeName(name)); }
    this.memberList = [...MEMBERS, ...(scope.members ?? [])];
    this.members = new Names(null);
    for (const name of this.memberList) this.members.add(name);
  }

  // --- helpers ---

  private get token() { return this.tokens[this.pos]; }
  private peek(offset = 1) { return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)]; }
  private isOp(text: string, token = this.token) { return token.type === 'op' && token.text === text; }
  private isWord(text: string, token = this.token) { return token.type === 'name' && token.text === text; }
  private fail(message: string, token = this.token): never { throw new FeelSyntaxError(message, token.start, this.source); }
  private describe(token = this.token) { return token.type === 'eof' ? 'the end' : token.type === 'string' ? 'a text' : `"${token.text}"`; }
  private expectOp(text: string, why = '') {
    if (!this.isOp(text)) this.fail(`Expected "${text}"${why ? ` ${why}` : ''} but found ${this.describe()}`);
    return this.tokens[this.pos++];
  }
  private expectWord(text: string) {
    if (!this.isWord(text)) this.fail(`Expected "${text}" but found ${this.describe()}`);
    return this.tokens[this.pos++];
  }
  private get last() { return this.tokens[this.pos - 1]?.end ?? 0; }

  private nested<T>(fn: () => T): T {
    if (++this.depth > MAX_DEPTH) this.fail('The expression is nested too deeply');
    try { return fn(); } finally { this.depth -= 1; }
  }

  private attempt<T>(fn: () => T | null): T | null {
    const saved = { pos: this.pos, unknown: this.unknown.length, used: new Set(this.used), functions: new Set(this.functions) };
    const restore = () => {
      this.pos = saved.pos;
      this.unknown.length = saved.unknown;
      for (const u of [...this.used]) if (!saved.used.has(u)) this.used.delete(u);
      for (const f of [...this.functions]) if (!saved.functions.has(f)) this.functions.delete(f);
    };
    try {
      const result = fn();
      if (result === null) restore();
      return result;
    } catch (error) {
      if (!(error instanceof FeelSyntaxError)) throw error;
      restore();
      return null;
    }
  }

  private within<T>(names: string[], fn: () => T, lenient = false): T {
    const outer = this.scope;
    // Inside a filter a name may still be the variable: it only stops being one under a parameter or an iterator.
    const shadowed = lenient ? [] : names.map(normalizeName).filter((n) => this.variables.has(n));
    this.scope = new Names(outer, lenient || outer.lenient);
    for (const name of names) this.scope.add(name);
    for (const n of shadowed) this.variables.delete(n);
    try { return fn(); } finally { this.scope = outer; for (const n of shadowed) this.variables.add(n); }
  }

  private matchAt(names: Names, accept?: (known: KnownName, next: Token) => boolean): KnownName | null {
    const first = this.token;
    let best: KnownName | null = null;
    for (const known of names.candidates(first.text)) {
      if (best && known.tokens.length <= best.tokens.length) continue;
      let ok = this.pos + known.tokens.length < this.tokens.length;
      for (let i = 0; ok && i < known.tokens.length; i++) {
        const t = this.tokens[this.pos + i];
        ok = t.type !== 'string' && t.type !== 'temporal' && t.type !== 'eof' && t.text === known.tokens[i];
      }
      if (ok && (!accept || accept(known, this.tokens[this.pos + known.tokens.length]))) best = known;
    }
    return best;
  }

  /** The longest known name starting here (a built-in of several words only when it is called). */
  private matchName(): KnownName | null {
    return this.matchAt(this.scope, (known, next) => !known.builtin || known.tokens.length === 1 || (next.type === 'op' && next.text === '('));
  }

  /** Words up to a colon: context keys and named arguments. */
  private keyBeforeColon(): string | null {
    if (this.token.type === 'string' && this.isOp(':', this.peek())) {
      const key = this.token.text;
      this.pos += 2;
      return key;
    }
    let end = this.pos;
    while (this.tokens[end].type === 'name' || this.tokens[end].type === 'number' || (this.tokens[end].type === 'op' && "+-*/'.".includes(this.tokens[end].text) && end > this.pos)) end += 1;
    if (end === this.pos || this.token.type !== 'name' || !this.isOp(':', this.tokens[end])) return null;
    const key = normalizeName(this.source.slice(this.token.start, this.tokens[end - 1].end));
    this.pos = end + 1;
    return key;
  }

  // --- entry points ---

  expressionToEnd(): Expr {
    const ast = this.expression();
    if (this.token.type !== 'eof') this.fail(`Unexpected ${this.describe()}`);
    return ast;
  }

  unaryTestsToEnd(): UnaryTests {
    const source = this.source.trim();
    if (source === '' || source === '-') return { any: true, negated: false, tests: [], source: '-' };
    if (this.isWord('not') && this.isOp('(', this.peek()) && !this.scopeHas('not')) {
      const negated = this.attempt(() => {
        this.pos += 2;
        const tests = this.tests(')');
        this.expectOp(')');
        return this.token.type === 'eof' ? tests : null;
      });
      if (negated) return { any: false, negated: true, tests: negated, source };
    }
    const tests = this.tests('');
    if (this.token.type !== 'eof') this.fail(`Unexpected ${this.describe()}`);
    return { any: false, negated: false, tests, source };
  }

  private scopeHas(name: string) {
    for (const known of this.scope.candidates(name)) if (!known.builtin && known.name === name) return true;
    return false;
  }

  private tests(_close: string): Test[] {
    const tests = [this.test()];
    while (this.isOp(',')) { this.pos += 1; tests.push(this.test()); }
    return tests;
  }

  private test(): Test {
    const start = this.token.start;
    if (this.token.type === 'op' && COMPARISONS.has(this.token.text)) {
      const op = this.tokens[this.pos++].text as ComparisonOperator;
      const operand = this.additive();
      // `>= 10 and < 20` is a common slip: say what to write instead.
      if (this.isWord('and') || this.isWord('or')) this.fail('A test is one comparison: write a range such as [10..20), or separate alternatives with commas');
      return { type: 'op', op, operand, start, end: this.last };
    }
    const expr = this.expression();
    let usesInput = false;
    walk(expr, (n) => { if (n.type === 'input') usesInput = true; });
    return { type: 'expr', expr, usesInput, start, end: this.last };
  }

  // --- expressions ---

  expression(): Expr { return this.nested(() => this.or()); }

  private or(): Expr {
    let left = this.and();
    while (this.isWord('or')) { this.pos += 1; const right = this.and(); left = { type: 'or', left, right, start: left.start, end: this.last }; }
    return left;
  }

  private and(): Expr {
    let left = this.comparison();
    while (this.isWord('and')) { this.pos += 1; const right = this.comparison(); left = { type: 'and', left, right, start: left.start, end: this.last }; }
    return left;
  }

  private comparison(): Expr {
    let left = this.additive();
    for (; ;) {
      if (this.token.type === 'op' && COMPARISONS.has(this.token.text)) {
        const op = this.tokens[this.pos++].text as ComparisonOperator;
        const right = this.additive();
        left = { type: 'compare', op, left, right, start: left.start, end: this.last };
      } else if (this.isWord('between')) {
        this.pos += 1;
        const low = this.additive();
        this.expectWord('and');
        const high = this.additive();
        left = { type: 'between', value: left, low, high, start: left.start, end: this.last };
      } else if (this.isWord('in')) {
        this.pos += 1;
        left = { type: 'in', value: left, tests: this.inTests(), start: left.start, end: this.last };
      } else return left;
    }
  }

  private inTests(): Test[] {
    if (this.isOp('(')) {
      const list = this.attempt(() => {
        this.pos += 1;
        const tests = this.tests(')');
        if (!this.isOp(')')) return null;
        this.pos += 1;
        return tests;
      });
      if (list) return list;
    }
    const start = this.token.start;
    if (this.token.type === 'op' && COMPARISONS.has(this.token.text)) return [this.test()];
    const expr = this.additive();
    return [{ type: 'expr', expr, usesInput: false, start, end: this.last }];
  }

  private additive(): Expr {
    let left = this.multiplicative();
    while (this.isOp('+') || this.isOp('-')) {
      const op = this.tokens[this.pos++].text as BinaryOperator;
      const right = this.multiplicative();
      left = { type: 'binary', op, left, right, start: left.start, end: this.last };
    }
    return left;
  }

  private multiplicative(): Expr {
    let left = this.exponent();
    while (this.isOp('*') || this.isOp('/')) {
      const op = this.tokens[this.pos++].text as BinaryOperator;
      const right = this.exponent();
      left = { type: 'binary', op, left, right, start: left.start, end: this.last };
    }
    return left;
  }

  private exponent(): Expr {
    let left = this.unary();
    while (this.isOp('**')) { this.pos += 1; const right = this.unary(); left = { type: 'binary', op: '**', left, right, start: left.start, end: this.last }; }
    return left;
  }

  private unary(): Expr {
    if (this.isOp('-')) {
      const start = this.tokens[this.pos++].start;
      const operand = this.nested(() => this.unary());
      return { type: 'negate', operand, start, end: this.last };
    }
    return this.instance();
  }

  private instance(): Expr {
    const value = this.postfix();
    if (this.isWord('instance') && this.isWord('of', this.peek())) {
      this.pos += 2;
      return { type: 'instance', value, of: this.typeExpr(), start: value.start, end: this.last };
    }
    return value;
  }

  private startsExpression(token: Token): boolean {
    if (token.type === 'eof') return false;
    if (token.type === 'op') return ['(', '[', ']', '{', '-', '?', '<', '<=', '>', '>=', '=', '!='].includes(token.text);
    if (token.type === 'name') return !['and', 'or', 'then', 'else', 'return', 'satisfies', 'between', 'in', 'instance'].includes(token.text);
    return true;
  }

  private postfix(): Expr {
    let base = this.primary();
    for (; ;) {
      if (this.isOp('.')) {
        this.pos += 1;
        if (this.token.type !== 'name') this.fail(`Expected a property name after "." but found ${this.describe()}`);
        const known = this.matchAt(this.members);
        const name = known?.name ?? this.token.text;
        this.pos += known?.tokens.length ?? 1;
        base = { type: 'path', base, name, start: base.start, end: this.last };
      } else if (this.isOp('[') && this.startsExpression(this.peek()) && !this.isOp(']', this.peek())) {
        this.pos += 1;
        const condition = this.within(this.memberList.concat('item'), () => this.expression(), true);
        this.expectOp(']', 'to close the filter');
        base = { type: 'filter', base, condition, start: base.start, end: this.last };
      } else if (this.isOp('(') && (base.type === 'name' || base.type === 'path' || base.type === 'function' || base.type === 'call' || base.type === 'filter')) {
        base = this.call(base);
      } else return base;
    }
  }

  private call(fn: Expr): Expr {
    this.expectOp('(');
    const args: Expr[] = [];
    let names: string[] | null = null;
    if (!this.isOp(')')) {
      for (; ;) {
        const key = this.keyBeforeColon();
        if (key !== null) {
          if (args.length && !names) this.fail('Named and positional arguments cannot be mixed');
          (names ??= []).push(key);
        } else if (names) this.fail('Named and positional arguments cannot be mixed');
        args.push(this.expression());
        if (!this.isOp(',')) break;
        this.pos += 1;
      }
    }
    this.expectOp(')', 'to close the arguments');
    if (fn.type === 'name' && BUILTIN_NAMES.has(fn.name)) this.functions.add(fn.name);
    return { type: 'call', fn, args, names, start: fn.start, end: this.last };
  }

  private primary(): Expr {
    const token = this.token;
    const start = token.start;
    switch (token.type) {
      case 'number': this.pos += 1; return { type: 'number', text: token.text, start, end: token.end };
      case 'string': this.pos += 1; return { type: 'string', value: token.text, start, end: token.end };
      case 'temporal': this.pos += 1; return { type: 'temporal', text: token.text, start, end: token.end };
      case 'eof': return this.fail('An expression is missing');
      case 'op': return this.punctuated(token);
      default: break;
    }
    const known = this.matchName();
    if (known && (known.tokens.length > 1 || !KEYWORDS.has(token.text))) {
      this.pos += known.tokens.length;
      if (!known.builtin && this.variables.has(known.name)) this.used.add(known.name);
      return { type: 'name', name: known.name, start, end: this.last };
    }
    switch (token.text) {
      case 'true': case 'false': this.pos += 1; return { type: 'boolean', value: token.text === 'true', start, end: token.end };
      case 'null': this.pos += 1; return { type: 'null', start, end: token.end };
      case 'if': return this.conditional();
      case 'for': return this.iteration();
      case 'some': case 'every': return this.quantified();
      case 'function': return this.functionDefinition();
      default: break;
    }
    if (KEYWORDS.has(token.text)) this.fail(`Unexpected "${token.text}"`);
    this.pos += 1;
    if (!this.scope.lenient) this.unknown.push({ name: token.text, position: start });
    return { type: 'name', name: token.text, unknown: true, start, end: token.end };
  }

  private punctuated(token: Token): Expr {
    const start = token.start;
    if (token.text === '?') { this.pos += 1; return { type: 'input', start, end: token.end }; }
    if (token.text === '{') return this.context();
    if (token.text === '(') {
      this.pos += 1;
      // Unary ranges: (< 5), (>= 10), (= x).
      if (this.token.type === 'op' && COMPARISONS.has(this.token.text)) {
        const op = this.tokens[this.pos++].text as ComparisonOperator;
        const bound = this.additive();
        this.expectOp(')');
        if (op === '!=') this.fail('!= does not describe a range', token);
        const inclusive = op.endsWith('=');
        return op === '='
          ? { type: 'range', startIncluded: true, from: bound, to: bound, endIncluded: true, start, end: this.last }
          : op.startsWith('<')
            ? { type: 'range', startIncluded: false, from: null, to: bound, endIncluded: inclusive, start, end: this.last }
            : { type: 'range', startIncluded: inclusive, from: bound, to: null, endIncluded: false, start, end: this.last };
      }
      const inner = this.expression();
      if (this.isOp('..')) return this.rangeFrom(inner, false, start);
      this.expectOp(')', 'to close the parenthesis');
      return { ...inner, start, end: this.last };
    }
    if (token.text === ']') {
      this.pos += 1;
      const from = this.additive();
      if (!this.isOp('..')) this.fail(`Expected ".." (an open range) but found ${this.describe()}`);
      return this.rangeFrom(from, false, start);
    }
    if (token.text === '[') {
      this.pos += 1;
      const items: Expr[] = [];
      if (!this.isOp(']')) {
        const first = this.expression();
        if (this.isOp('..')) return this.rangeFrom(first, true, start);
        items.push(first);
        while (this.isOp(',')) { this.pos += 1; items.push(this.expression()); }
      }
      this.expectOp(']', 'to close the list');
      return { type: 'list', items, start, end: this.last };
    }
    return this.fail(`Unexpected "${token.text}"`);
  }

  private rangeFrom(from: Expr, startIncluded: boolean, start: number): Expr {
    this.expectOp('..');
    const to = this.additive();
    const close = this.token;
    if (!this.isOp(']') && !this.isOp(')') && !this.isOp('[')) this.fail(`Expected "]", ")" or "[" to close the range but found ${this.describe()}`);
    this.pos += 1;
    return { type: 'range', startIncluded, from, to, endIncluded: close.text === ']', start, end: close.end };
  }

  private context(): Expr {
    const start = this.expectOp('{').start;
    const entries: Array<{ key: string; value: Expr }> = [];
    const outer = this.scope;
    try {
      while (!this.isOp('}')) {
        const key = this.keyBeforeColon();
        if (key === null) this.fail(`Expected "name: value" but found ${this.describe()}`);
        if (entries.some((e) => e.key === key)) this.fail(`The entry "${key}" appears twice`);
        const value = this.expression();
        entries.push({ key: key!, value });
        // Later entries see earlier ones, and their names become members for paths.
        this.scope = new Names(this.scope, this.scope.lenient).add(key!);
        this.members.add(key!);
        this.memberList.push(key!);
        if (!this.isOp(',')) break;
        this.pos += 1;
      }
    } finally { this.scope = outer; }
    this.expectOp('}', 'to close the context');
    return { type: 'context', entries, start, end: this.last };
  }

  private conditional(): Expr {
    const start = this.expectWord('if').start;
    const condition = this.expression();
    this.expectWord('then');
    const then = this.expression();
    this.expectWord('else');
    const otherwise = this.expression();
    return { type: 'if', condition, then, else: otherwise, start, end: this.last };
  }

  private variableName(): string {
    if (this.token.type !== 'name') this.fail(`Expected a variable name but found ${this.describe()}`);
    const from = this.token.start;
    let end = this.token.end;
    this.pos += 1;
    while (this.token.type === 'name' && !this.isWord('in')) { end = this.token.end; this.pos += 1; }
    return normalizeName(this.source.slice(from, end));
  }

  private iterators(until: string, extra: string[], body: () => Expr): { iterators: Iterator[]; body: Expr } {
    const iterators: Iterator[] = [];
    const next = (): Expr => {
      const name = this.variableName();
      this.expectWord('in');
      const from = this.expression();
      let to: Expr | null = null;
      if (this.isOp('..')) { this.pos += 1; to = this.expression(); }
      iterators.push({ name, from, to });
      return this.within([name], () => {
        if (this.isOp(',')) { this.pos += 1; return next(); }
        this.expectWord(until);
        return this.within(extra, body);
      });
    };
    return { body: next(), iterators };
  }

  private iteration(): Expr {
    const start = this.expectWord('for').start;
    const { iterators, body } = this.iterators('return', ['partial'], () => this.expression());
    return { type: 'for', iterators, body, start, end: this.last };
  }

  private quantified(): Expr {
    const token = this.tokens[this.pos++];
    const { iterators, body } = this.iterators('satisfies', [], () => this.expression());
    return { type: 'quantified', quantifier: token.text as 'some' | 'every', iterators, condition: body, start: token.start, end: this.last };
  }

  private functionDefinition(): Expr {
    const start = this.expectWord('function').start;
    this.expectOp('(');
    const params: Array<{ name: string; type: TypeExpr | null }> = [];
    while (!this.isOp(')')) {
      if (this.token.type !== 'name') this.fail(`Expected a parameter name but found ${this.describe()}`);
      const from = this.token.start;
      while (this.token.type === 'name') this.pos += 1;
      const name = normalizeName(this.source.slice(from, this.last));
      let type: TypeExpr | null = null;
      if (this.isOp(':')) { this.pos += 1; type = this.typeExpr(); }
      params.push({ name, type });
      if (!this.isOp(',')) break;
      this.pos += 1;
    }
    this.expectOp(')');
    if (this.isWord('external')) this.fail('External functions (Java, PMML) are not supported: decisions must be self-contained');
    const body = this.within(params.map((p) => p.name), () => this.expression());
    return { type: 'function', params, body, start, end: this.last };
  }

  typeExpr(): TypeExpr {
    return this.nested(() => {
      if (this.token.type !== 'name') this.fail(`Expected a type but found ${this.describe()}`);
      const from = this.token.start;
      const word = this.token.text;
      if (word === 'function' && this.isOp('<', this.peek())) {
        this.pos += 2;
        const params: TypeExpr[] = [];
        while (!this.isOp('>')) { params.push(this.typeExpr()); if (!this.isOp(',')) break; this.pos += 1; }
        this.expectOp('>');
        this.expectOp('->');
        return { kind: 'function', params, result: this.typeExpr() };
      }
      if ((word === 'list' || word === 'range') && this.isOp('<', this.peek())) {
        this.pos += 2;
        const of = this.typeExpr();
        this.expectOp('>');
        return { kind: word, of };
      }
      if (word === 'context' && this.isOp('<', this.peek())) {
        this.pos += 2;
        const members: Array<{ name: string; type: TypeExpr }> = [];
        while (!this.isOp('>')) {
          const key = this.keyBeforeColon();
          if (key === null) this.fail(`Expected "name: type" but found ${this.describe()}`);
          members.push({ name: key!, type: this.typeExpr() });
          if (!this.isOp(',')) break;
          this.pos += 1;
        }
        this.expectOp('>');
        return { kind: 'context', members };
      }
      for (const name of ['years and months duration', 'days and time duration', 'date and time']) {
        const words = name.split(' ');
        if (words.every((w, i) => this.isWord(w, this.peek(i)))) { this.pos += words.length; return { kind: 'named', name }; }
      }
      this.pos += 1;
      // Names of item definitions may have several words or a prefix (`t.Applicant`).
      while ((this.token.type === 'name' && !KEYWORDS.has(this.token.text)) || (this.isOp('.') && this.peek().type === 'name')) this.pos += this.isOp('.') ? 2 : 1;
      return { kind: 'named', name: normalizeName(this.source.slice(from, this.last)) };
    });
  }

  typeToEnd(): TypeExpr {
    const type = this.typeExpr();
    if (this.token.type !== 'eof') this.fail(`Unexpected ${this.describe()}`);
    return type;
  }
}

function run<T>(source: string, scope: ParseScope, parse: (p: Parser) => T): ParseResult<T> {
  const parser = new Parser(source, scope);
  const ast = parse(parser);
  return { ast, unknown: parser.unknown, used: [...parser.used], functions: [...parser.functions] };
}

export const parseExpression = (source: string, scope: ParseScope = {}): ParseResult<Expr> => run(source, scope, (p) => p.expressionToEnd());
export const parseUnaryTests = (source: string, scope: ParseScope = {}): ParseResult<UnaryTests> => run(source, scope, (p) => p.unaryTestsToEnd());
export const parseType = (source: string): TypeExpr => run(source, {}, (p) => p.typeToEnd()).ast;
