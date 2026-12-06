import { normalizeName } from '../feel/lexer';
import { CLASSIFICATIONS, decisionModelSchema, type DecisionModel, type DecisionTable, type HitPolicy, type ItemDefinition, type Logic } from '../model/schema';
import { graphOf } from '../model/graph';
import { child, childrenOf, parseXml, writeXml, XmlError, type Out, type XmlNode } from './xml';

/**
 * DMN XML (1.1 to 1.5): models made in other tools come in, models made here go out (1.3, with the diagram). What has
 * no counterpart in DMN — test cases, accepted gaps, optional inputs, whole-number columns, conduct rules — travels in
 * `extensionElements` under our own namespace, so an export imports back unchanged.
 */
const NS = 'https://www.omg.org/spec/DMN/20191111/MODEL/';
const LINTELIA = 'https://lintelia.dev/dmn/1';

const POLICY: Record<string, HitPolicy> = { UNIQUE: 'U', ANY: 'A', PRIORITY: 'P', FIRST: 'F', 'RULE ORDER': 'R', 'OUTPUT ORDER': 'O', COLLECT: 'C' };
const AGGREGATION: Record<string, HitPolicy> = { SUM: 'C+', MIN: 'C<', MAX: 'C>', COUNT: 'C#' };

const TYPE_IN: Record<string, string> = { dateTime: 'date and time', dayTimeDuration: 'days and time duration', yearMonthDuration: 'years and months duration', int: 'integer', long: 'number', double: 'number' };
const typeIn = (t: string | undefined): string | undefined => { const bare = t?.trim().replace(/^feel[:.]/, '').replace(/^[\w-]+:(?=[A-Za-z])/, ''); return bare ? TYPE_IN[bare] ?? bare : undefined; };
const typeOut = (t: string | undefined): string | undefined => (t === 'integer' ? 'number' : t);

export interface DmnImport { model: DecisionModel; warnings: string[] }

export function importDmn(source: string): DmnImport {
  const root = parseXml(source);
  if (root.local !== 'definitions') throw new XmlError('This is not a DMN file (no <definitions>)');
  const warnings: string[] = [];
  const usedIds = new Set<string>();
  const idMap = new Map<string, string>();
  const clean = (raw: string | undefined, fallback: string) => {
    let id = (raw ?? '').replace(/[^A-Za-z0-9_.-]/g, '_');
    if (!/^[A-Za-z_]/.test(id)) id = `${fallback}_${id}`;
    id = id.slice(0, 90);
    let unique = id;
    for (let n = 2; usedIds.has(unique); n++) unique = `${id}_${n}`;
    usedIds.add(unique);
    if (raw) idMap.set(raw, unique);
    return unique;
  };
  const text = (node: XmlNode | undefined) => child(node, 'text')?.text.trim() ?? '';
  const description = (node: XmlNode) => child(node, 'description')?.text.trim() || undefined;
  const nameOf = (node: XmlNode) => normalizeName(node.attributes.name || node.attributes.id || 'Untitled');
  const extension = (node: XmlNode, local: string) => child(child(node, 'extensionElements'), local);

  const itemDefinition = (node: XmlNode): ItemDefinition => ({
    name: nameOf(node),
    ...(childrenOf(node, 'itemComponent').length ? { components: childrenOf(node, 'itemComponent').map(itemDefinition) } : { type: extension(node, 'integer') ? 'integer' : typeIn(child(node, 'typeRef')?.text) ?? 'Any' }),
    ...(node.attributes.isCollection === 'true' ? { collection: true } : {}),
    ...(child(node, 'allowedValues') ? { allowedValues: text(child(node, 'allowedValues')) } : {}),
    ...(description(node) ? { description: description(node) } : {}),
  });

  const EXPRESSIONS = ['literalExpression', 'decisionTable', 'context', 'invocation', 'list', 'relation', 'functionDefinition', 'conditional', 'filter', 'for', 'some', 'every'];
  const expressionOf = (node: XmlNode | undefined) => node?.children.find((c) => EXPRESSIONS.includes(c.local));

  const table = (node: XmlNode): DecisionTable => {
    const policy = (node.attributes.hitPolicy ?? 'UNIQUE').toUpperCase();
    const aggregation = node.attributes.aggregation?.toUpperCase();
    const inputs = childrenOf(node, 'input').map((input, i) => {
      const e = child(input, 'inputExpression');
      const values = text(child(input, 'inputValues'));
      return {
        id: clean(input.attributes.id, `input${i + 1}`), expression: text(e),
        ...(input.attributes.label ? { label: input.attributes.label } : {}),
        ...(extension(input, 'integer') ? { type: 'integer' } : typeIn(e?.attributes.typeRef) ? { type: typeIn(e?.attributes.typeRef) } : {}),
        ...(values ? { allowedValues: values } : {}),
      };
    });
    const outputs = childrenOf(node, 'output').map((output, i) => {
      const values = text(child(output, 'outputValues'));
      const fallback = text(child(output, 'defaultOutputEntry'));
      return {
        id: clean(output.attributes.id, `output${i + 1}`),
        ...(output.attributes.name ? { name: normalizeName(output.attributes.name) } : {}),
        ...(output.attributes.label ? { label: output.attributes.label } : {}),
        ...(extension(output, 'integer') ? { type: 'integer' } : typeIn(output.attributes.typeRef) ? { type: typeIn(output.attributes.typeRef) } : {}),
        ...(values ? { allowedValues: values } : {}), ...(fallback ? { default: fallback } : {}),
      };
    });
    const gaps = extension(node, 'acceptGaps')?.text.trim();
    return {
      kind: 'table', hitPolicy: policy === 'COLLECT' && aggregation ? AGGREGATION[aggregation] ?? 'C' : POLICY[policy] ?? 'U', inputs, outputs,
      rules: childrenOf(node, 'rule').map((rule, i) => {
        const note = childrenOf(rule, 'annotationEntry').map(text).filter(Boolean).join(' · ') || description(rule);
        return {
          id: clean(rule.attributes.id, `rule${i + 1}`),
          when: childrenOf(rule, 'inputEntry').map((e) => text(e) || '-'),
          then: childrenOf(rule, 'outputEntry').map((e) => text(e)),
          ...(note ? { annotation: note } : {}),
        };
      }),
      ...(gaps ? { acceptGaps: { reason: gaps } } : {}),
    };
  };

  const logic = (node: XmlNode | undefined, owner: string): Logic => {
    switch (node?.local) {
      case 'decisionTable': return table(node);
      case 'literalExpression': {
        const language = node.attributes.expressionLanguage ?? root.attributes.expressionLanguage ?? '';
        if (language && !/feel|FEEL/i.test(language)) warnings.push(`"${owner}" is written in ${language}: check that it is valid FEEL`);
        return { kind: 'literal', text: text(node) };
      }
      case 'context': {
        const entries = childrenOf(node, 'contextEntry');
        const named = entries.filter((e) => child(e, 'variable'));
        const last = entries.find((e) => !child(e, 'variable'));
        return {
          kind: 'context',
          entries: named.map((e) => ({ name: nameOf(child(e, 'variable')!), ...(typeIn(child(e, 'variable')!.attributes.typeRef) ? { type: typeIn(child(e, 'variable')!.attributes.typeRef) } : {}), logic: logic(expressionOf(e), owner) })),
          ...(last ? { result: logic(expressionOf(last), owner) } : {}),
        };
      }
      case 'invocation': return {
        kind: 'invocation', function: text(child(node, 'literalExpression')),
        bindings: childrenOf(node, 'binding').map((b) => ({ name: nameOf(child(b, 'parameter') ?? b), logic: logic(expressionOf(b), owner) })),
      };
      case 'list': return { kind: 'list', items: node.children.filter((c) => EXPRESSIONS.includes(c.local)).map((c) => logic(c, owner)) };
      case 'relation': return {
        kind: 'relation', columns: childrenOf(node, 'column').map((c) => ({ name: nameOf(c), ...(typeIn(c.attributes.typeRef) ? { type: typeIn(c.attributes.typeRef) } : {}) })),
        rows: childrenOf(node, 'row').map((r) => r.children.filter((c) => c.local === 'literalExpression').map(text)),
      };
      case 'functionDefinition': return { kind: 'literal', text: `function(${childrenOf(node, 'formalParameter').map(nameOf).join(', ')}) ${feelOf(logic(expressionOf(node), owner), owner)}` };
      case 'conditional': return { kind: 'literal', text: `if ${part(node, 'if', owner)} then ${part(node, 'then', owner)} else ${part(node, 'else', owner)}` };
      case 'filter': return { kind: 'literal', text: `(${part(node, 'in', owner)})[${part(node, 'match', owner)}]` };
      case 'for': return { kind: 'literal', text: `for ${node.attributes.iteratorVariable} in ${part(node, 'in', owner)} return ${part(node, 'return', owner)}` };
      case 'some': case 'every': return { kind: 'literal', text: `${node.local} ${node.attributes.iteratorVariable} in ${part(node, 'in', owner)} satisfies ${part(node, 'satisfies', owner)}` };
      default:
        warnings.push(`"${owner}" has no logic`);
        return { kind: 'literal', text: 'null' };
    }
  };
  const feelOf = (l: Logic, owner: string): string => {
    if (l.kind === 'literal') return l.text;
    if (l.kind === 'context' && !l.result) return `{${l.entries.map((e) => `${e.name}: ${feelOf(e.logic, owner)}`).join(', ')}}`;
    if (l.kind === 'list') return `[${l.items.map((i) => feelOf(i, owner)).join(', ')}]`;
    warnings.push(`"${owner}": a ${l.kind} inside another expression could not be imported`);
    return 'null';
  };
  const part = (node: XmlNode, local: string, owner: string) => feelOf(logic(expressionOf(child(node, local)), owner), owner);

  for (const i of childrenOf(root, 'import')) warnings.push(`The import of "${i.attributes.name ?? i.attributes.namespace}" was left out: models here are self-contained`);
  for (const s of childrenOf(root, 'decisionService')) warnings.push(`The decision service "${nameOf(s)}" was left out: every decision can be evaluated on its own`);
  const inputs = childrenOf(root, 'inputData').map((node) => {
    const v = child(node, 'variable');
    const allowed = extension(node, 'allowedValues')?.text.trim();
    const classification = extension(node, 'classification')?.text.trim();
    const justification = extension(node, 'justification')?.text.trim();
    return {
      id: clean(node.attributes.id, 'input'), name: nameOf(node),
      type: extension(node, 'integer') ? 'integer' : typeIn(v?.attributes.typeRef) ?? 'Any',
      ...(description(node) ? { description: description(node) } : {}),
      ...(allowed ? { allowedValues: allowed } : {}),
      ...(extension(node, 'optional') ? { optional: true } : {}),
      ...(classification && (CLASSIFICATIONS as readonly string[]).includes(classification) ? { classification } : {}),
      ...(justification ? { justification } : {}),
    };
  });
  const sources = childrenOf(root, 'knowledgeSource').map((node) => ({ id: clean(node.attributes.id, 'source'), name: nameOf(node), ...(description(node) ? { description: description(node) } : {}), ...(node.attributes.locationURI ? { url: node.attributes.locationURI } : {}) }));
  const knowledgeNodes = childrenOf(root, 'businessKnowledgeModel');
  const decisionNodes = childrenOf(root, 'decision');
  const ids = new Map<XmlNode, string>();
  for (const node of knowledgeNodes) ids.set(node, clean(node.attributes.id, 'knowledge'));
  for (const node of decisionNodes) ids.set(node, clean(node.attributes.id, 'decision'));
  const refs = (node: XmlNode, requirement: string, ref: string) => childrenOf(node, requirement).flatMap((r) => childrenOf(r, ref)).map((r) => (r.attributes.href ?? '').split('#').pop()!)
    .map((href) => { const id = idMap.get(href); if (!id) warnings.push(`"${nameOf(node)}" requires "${href}", which is not in the file`); return id; }).filter((i): i is string => !!i);
  const layout: Record<string, { x: number; y: number }> = {};
  const annotationNodes = childrenOf(root, 'textAnnotation');
  for (const node of annotationNodes) ids.set(node, clean(node.attributes.id, 'note'));
  const annotations = annotationNodes.map((node) => {
    const link = childrenOf(root, 'association').map((a) => [child(a, 'sourceRef'), child(a, 'targetRef')].map((r) => (r?.attributes.href ?? '').split('#').pop()!)).find((ends) => ends.includes(node.attributes.id ?? ''));
    const about = link ? idMap.get(link.find((e) => e !== node.attributes.id)!) : undefined;
    return { id: ids.get(node)!, text: child(node, 'text')?.text.trim() ?? '', ...(about ? { about } : {}) };
  });
  const shapes = (node: XmlNode) => { for (const c of node.children) { if (c.local === 'DMNShape') { const id = idMap.get((c.attributes.dmnElementRef ?? '').split(':').pop()!); const b = child(c, 'Bounds'); if (id && b) layout[id] = { x: Number(b.attributes.x) || 0, y: Number(b.attributes.y) || 0 }; } else if (c.children.length) shapes(c); } };

  const model = {
    schemaVersion: '1' as const, name: root.attributes.name || 'Imported model', description: description(root), namespace: root.attributes.namespace,
    types: childrenOf(root, 'itemDefinition').map(itemDefinition), inputs, sources,
    knowledge: knowledgeNodes.map((node) => {
      const fn = child(node, 'encapsulatedLogic');
      if (fn?.attributes.kind && fn.attributes.kind.toUpperCase() !== 'FEEL') warnings.push(`"${nameOf(node)}" is a ${fn.attributes.kind} function: rewrite it in FEEL`);
      return {
        id: ids.get(node)!, name: nameOf(node), description: description(node), type: typeIn(child(node, 'variable')?.attributes.typeRef),
        parameters: childrenOf(fn, 'formalParameter').map((p) => ({ name: nameOf(p), ...(typeIn(p.attributes.typeRef) ? { type: typeIn(p.attributes.typeRef) } : {}) })),
        requires: refs(node, 'knowledgeRequirement', 'requiredKnowledge'), logic: logic(expressionOf(fn), nameOf(node)),
      };
    }),
    decisions: decisionNodes.map((node) => ({
      id: ids.get(node)!, name: nameOf(node), description: description(node), question: child(node, 'question')?.text.trim() || undefined,
      type: extension(node, 'integer') ? 'integer' : typeIn(child(node, 'variable')?.attributes.typeRef),
      requires: {
        inputs: refs(node, 'informationRequirement', 'requiredInput'), decisions: refs(node, 'informationRequirement', 'requiredDecision'),
        knowledge: refs(node, 'knowledgeRequirement', 'requiredKnowledge'), sources: refs(node, 'authorityRequirement', 'requiredAuthority').filter((id) => sources.some((s) => s.id === id)),
      },
      logic: logic(expressionOf(node), nameOf(node)),
    })),
    ...(annotations.length ? { annotations } : {}),
    tests: [] as unknown[],
    conduct: undefined as unknown,
    layout: undefined as Record<string, { x: number; y: number }> | undefined,
  };
  const di = child(root, 'DMNDI');
  if (di) shapes(di);
  if (Object.keys(layout).length) model.layout = layout;
  const tests = extension(root, 'tests')?.text;
  if (tests) { try { model.tests = JSON.parse(tests); } catch { warnings.push('The test cases in the file could not be read'); } }
  const conduct = extension(root, 'conduct')?.text;
  if (conduct) { try { model.conduct = JSON.parse(conduct); } catch { warnings.push('The conduct rules in the file could not be read'); } }
  const parsed = decisionModelSchema.safeParse(JSON.parse(JSON.stringify(model)));
  if (!parsed.success) throw new XmlError(`The file is not a usable model: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
  return { model: parsed.data, warnings: [...new Set(warnings)] };
}

export function exportDmn(model: DecisionModel): string {
  const policyOut: Record<HitPolicy, { hitPolicy: string; aggregation?: string }> = {
    U: { hitPolicy: 'UNIQUE' }, A: { hitPolicy: 'ANY' }, P: { hitPolicy: 'PRIORITY' }, F: { hitPolicy: 'FIRST' }, R: { hitPolicy: 'RULE ORDER' }, O: { hitPolicy: 'OUTPUT ORDER' },
    C: { hitPolicy: 'COLLECT' }, 'C+': { hitPolicy: 'COLLECT', aggregation: 'SUM' }, 'C<': { hitPolicy: 'COLLECT', aggregation: 'MIN' }, 'C>': { hitPolicy: 'COLLECT', aggregation: 'MAX' }, 'C#': { hitPolicy: 'COLLECT', aggregation: 'COUNT' },
  };
  // Ids are unique in the whole file: columns and rules carry those of their owner.
  const taken = new Set<string>([...model.inputs, ...model.decisions, ...model.knowledge, ...model.sources].map((e) => e.id));
  const unique = (id: string, owner: string) => { let out = taken.has(id) ? `${owner}_${id}` : id; for (let n = 2; taken.has(out); n++) out = `${owner}_${id}_${n}`; taken.add(out); return out; };
  const textOf = (tag: string, value: string, attributes: Out['attributes'] = {}): Out => ({ tag, attributes, children: [{ tag: 'text', text: value }] });
  const ext = (...children: Array<Out | null | false>): Out | null => { const list = children.filter((c): c is Out => !!c); return list.length ? { tag: 'extensionElements', children: list } : null; };
  const int = (type: string | undefined): Out | false => type === 'integer' && { tag: 'lintelia:integer' };
  const item = (d: ItemDefinition, tag: string): Out => ({
    tag, attributes: { name: d.name, isCollection: d.collection ? 'true' : undefined },
    children: [d.description ? { tag: 'description', text: d.description } : null, ext(int(d.type)), ...(d.components?.length ? d.components.map((c) => item(c, 'itemComponent')) : [{ tag: 'typeRef', text: typeOut(d.type) ?? 'Any' } as Out, d.allowedValues ? textOf('allowedValues', d.allowedValues) : null])],
  });
  const logic = (l: Logic, owner: string): Out => {
    switch (l.kind) {
      case 'literal': return textOf('literalExpression', l.text, { typeRef: typeOut(l.type) });
      case 'context': return {
        tag: 'context', children: [...l.entries.map((e): Out => ({ tag: 'contextEntry', children: [{ tag: 'variable', attributes: { name: e.name, typeRef: typeOut(e.type) } }, logic(e.logic, owner)] })),
          l.result ? { tag: 'contextEntry', children: [logic(l.result, owner)] } : null],
      };
      case 'invocation': return { tag: 'invocation', children: [textOf('literalExpression', l.function), ...l.bindings.map((b): Out => ({ tag: 'binding', children: [{ tag: 'parameter', attributes: { name: b.name } }, logic(b.logic, owner)] }))] };
      case 'list': return { tag: 'list', children: l.items.map((i) => logic(i, owner)) };
      case 'relation': return { tag: 'relation', children: [...l.columns.map((c): Out => ({ tag: 'column', attributes: { name: c.name, typeRef: typeOut(c.type) } })), ...l.rows.map((r): Out => ({ tag: 'row', children: l.columns.map((_, i) => textOf('literalExpression', r[i] ?? 'null')) }))] };
      default: return {
        tag: 'decisionTable', attributes: { ...policyOut[l.hitPolicy], preferredOrientation: 'Rule-as-Row' },
        children: [
          ext(l.acceptGaps ? { tag: 'lintelia:acceptGaps', text: l.acceptGaps.reason } : null),
          ...l.inputs.map((c): Out => ({ tag: 'input', attributes: { id: unique(c.id, owner), label: c.label }, children: [ext(int(c.type)), textOf('inputExpression', c.expression, { typeRef: typeOut(c.type) }), c.allowedValues ? textOf('inputValues', c.allowedValues) : null] })),
          ...l.outputs.map((o): Out => ({ tag: 'output', attributes: { id: unique(o.id, owner), name: o.name, label: o.label, typeRef: typeOut(o.type) }, children: [ext(int(o.type)), o.allowedValues ? textOf('outputValues', o.allowedValues) : null, o.default ? textOf('defaultOutputEntry', o.default) : null] })),
          l.rules.some((r) => r.annotation) ? { tag: 'annotation', attributes: { name: 'Annotation' } } : null,
          ...l.rules.map((r): Out => ({
            tag: 'rule', attributes: { id: unique(r.id, owner) },
            children: [...r.when.map((w) => textOf('inputEntry', w.trim() || '-')), ...r.then.map((t) => textOf('outputEntry', t)), l.rules.some((x) => x.annotation) ? textOf('annotationEntry', r.annotation ?? '') : null],
          })),
        ],
      };
    }
  };
  const graph = graphOf(model);
  const edge = (kind: string): string => ({ information: 'informationRequirement', knowledge: 'knowledgeRequirement', authority: 'authorityRequirement' }[kind]!);
  const requirementId = (from: string, to: string) => `req_${from}_${to}`;
  const requirement = (kind: string, ref: string, from: string, to: string): Out => ({ tag: edge(kind), attributes: { id: requirementId(from, to) }, children: [{ tag: ref, attributes: { href: `#${from}` } }] });
  const root: Out = {
    tag: 'definitions',
    attributes: {
      xmlns: NS, 'xmlns:dmndi': 'https://www.omg.org/spec/DMN/20191111/DMNDI/', 'xmlns:dc': 'http://www.omg.org/spec/DMN/20180521/DC/', 'xmlns:di': 'http://www.omg.org/spec/DMN/20180521/DI/', 'xmlns:lintelia': LINTELIA,
      id: 'definitions', name: model.name, namespace: model.namespace ?? LINTELIA, expressionLanguage: 'https://www.omg.org/spec/DMN/20191111/FEEL/', exporter: 'Lintelia',
    },
    children: [
      model.description ? { tag: 'description', text: model.description } : null,
      ext(model.tests.length ? { tag: 'lintelia:tests', text: JSON.stringify(model.tests) } : null, model.conduct ? { tag: 'lintelia:conduct', text: JSON.stringify(model.conduct) } : null),
      ...model.types.map((t) => item(t, 'itemDefinition')),
      ...model.inputs.map((i): Out => ({
        tag: 'inputData', attributes: { id: i.id, name: i.name },
        children: [i.description ? { tag: 'description', text: i.description } : null, ext(int(i.type), i.optional ? { tag: 'lintelia:optional' } : null, i.allowedValues ? { tag: 'lintelia:allowedValues', text: i.allowedValues } : null,
          i.classification ? { tag: 'lintelia:classification', text: i.classification } : null, i.justification ? { tag: 'lintelia:justification', text: i.justification } : null), { tag: 'variable', attributes: { name: i.name, typeRef: i.type === 'Any' ? undefined : typeOut(i.type) } }],
      })),
      ...model.sources.map((s): Out => ({ tag: 'knowledgeSource', attributes: { id: s.id, name: s.name, locationURI: s.url }, children: [s.description ? { tag: 'description', text: s.description } : null] })),
      ...model.knowledge.map((k): Out => ({
        tag: 'businessKnowledgeModel', attributes: { id: k.id, name: k.name },
        children: [k.description ? { tag: 'description', text: k.description } : null, { tag: 'variable', attributes: { name: k.name, typeRef: typeOut(k.type) } },
          { tag: 'encapsulatedLogic', children: [...k.parameters.map((p): Out => ({ tag: 'formalParameter', attributes: { name: p.name, typeRef: typeOut(p.type) } })), logic(k.logic, k.id)] },
          ...k.requires.map((r) => requirement('knowledge', 'requiredKnowledge', r, k.id))],
      })),
      ...model.decisions.map((d): Out => ({
        tag: 'decision', attributes: { id: d.id, name: d.name },
        children: [d.description ? { tag: 'description', text: d.description } : null, ext(int(d.type)), d.question ? { tag: 'question', text: d.question } : null, { tag: 'variable', attributes: { name: d.name, typeRef: typeOut(d.type) } },
          ...d.requires.inputs.map((r) => requirement('information', 'requiredInput', r, d.id)), ...d.requires.decisions.map((r) => requirement('information', 'requiredDecision', r, d.id)),
          ...d.requires.knowledge.map((r) => requirement('knowledge', 'requiredKnowledge', r, d.id)), ...d.requires.sources.map((r) => requirement('authority', 'requiredAuthority', r, d.id)),
          logic(d.logic, d.id)],
      })),
      ...(model.annotations ?? []).map((a): Out => ({ tag: 'textAnnotation', attributes: { id: a.id }, children: [{ tag: 'text', text: a.text }] })),
      ...(model.annotations ?? []).filter((a) => a.about).map((a): Out => ({ tag: 'association', attributes: { id: `about_${a.id}` }, children: [{ tag: 'sourceRef', attributes: { href: `#${a.about}` } }, { tag: 'targetRef', attributes: { href: `#${a.id}` } }] })),
      {
        tag: 'dmndi:DMNDI', children: [{
          tag: 'dmndi:DMNDiagram', attributes: { id: 'diagram' },
          children: [
            ...graph.nodes.map((n): Out => ({ tag: 'dmndi:DMNShape', attributes: { id: `shape_${n.id}`, dmnElementRef: n.id }, children: [{ tag: 'dc:Bounds', attributes: { x: n.x, y: n.y, width: n.width, height: n.height } }] })),
            ...graph.edges.map((e): Out => {
              const [a, b] = [graph.nodes.find((n) => n.id === e.from)!, graph.nodes.find((n) => n.id === e.to)!];
              return { tag: 'dmndi:DMNEdge', attributes: { id: `edge_${e.from}_${e.to}`, dmnElementRef: e.kind === 'association' ? `about_${e.to}` : requirementId(e.from, e.to) }, children: [{ tag: 'di:waypoint', attributes: { x: a.x + a.width / 2, y: a.y } }, ...(e.points ?? []).map((p): Out => ({ tag: 'di:waypoint', attributes: { x: p.x, y: p.y } })), { tag: 'di:waypoint', attributes: { x: b.x + b.width / 2, y: b.y + b.height } }] };
            }),
          ],
        }],
      },
    ],
  };
  return `<?xml version="1.0" encoding="UTF-8"?>\n${writeXml(root)}\n`;
}
