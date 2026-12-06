import { z } from 'zod';

/**
 * A decision model (a DMN `definitions`): input data, decisions and the requirements between them (the DRD), business
 * knowledge models, item definitions and test cases. Stored as JSON, edited in the back office, exchanged as DMN XML.
 */
const text = z.string().max(20_000);
const id = z.string().regex(/^[A-Za-z_][A-Za-z0-9_.-]{0,95}$/, 'letters, digits, _ . and -');
/** Names are FEEL names: words, with spaces and a few signs. */
const name = z.string().min(1).max(120);

export const HIT_POLICIES = ['U', 'A', 'P', 'F', 'R', 'O', 'C', 'C+', 'C<', 'C>', 'C#'] as const;
export type HitPolicy = (typeof HIT_POLICIES)[number];
export const HIT_POLICY_INFO: Record<HitPolicy, { name: string; description: string; multiple: boolean }> = {
  U: { name: 'Unique', description: 'Exactly one rule applies; two at once is an error.', multiple: false },
  A: { name: 'Any', description: 'Several rules may apply if they all give the same result.', multiple: false },
  P: { name: 'Priority', description: 'The applicable rule whose output comes first in the output values.', multiple: false },
  F: { name: 'First', description: 'The first applicable rule, from top to bottom.', multiple: false },
  R: { name: 'Rule order', description: 'The results of all applicable rules, from top to bottom.', multiple: true },
  O: { name: 'Output order', description: 'The results of all applicable rules, in the order of the output values.', multiple: true },
  C: { name: 'Collect', description: 'The results of all applicable rules.', multiple: true },
  'C+': { name: 'Collect, sum', description: 'The sum of the results of all applicable rules.', multiple: true },
  'C<': { name: 'Collect, minimum', description: 'The smallest result of the applicable rules.', multiple: true },
  'C>': { name: 'Collect, maximum', description: 'The largest result of the applicable rules.', multiple: true },
  'C#': { name: 'Collect, count', description: 'How many rules apply.', multiple: true },
};

export const tableSchema = z.object({
  kind: z.literal('table'),
  hitPolicy: z.enum(HIT_POLICIES).default('U'),
  inputs: z.array(z.object({
    id,
    label: z.string().max(200).optional(),
    /** FEEL expression tested by the column. */
    expression: text,
    type: z.string().max(200).optional(),
    /** Unary tests every value satisfies, e.g. `"retail", "business"` or `[0..120]`: the domain of the analysis. */
    allowedValues: text.optional(),
  })).min(1).max(60),
  outputs: z.array(z.object({
    id,
    /** Needed when the table has several outputs (the name of the member of the result). */
    name: name.optional(),
    label: z.string().max(200).optional(),
    type: z.string().max(200).optional(),
    /** Values the output may take; their order is the priority for P and O. */
    allowedValues: text.optional(),
    /** Result when no rule applies. */
    default: text.optional(),
  })).min(1).max(30),
  rules: z.array(z.object({
    id,
    when: z.array(text),
    then: z.array(text),
    annotation: z.string().max(2000).optional(),
  })).max(2000),
  /** The inputs no rule covers are intended: who says so and why is part of the published model. */
  acceptGaps: z.object({ reason: z.string().min(3).max(1000) }).optional(),
});
export type DecisionTable = z.infer<typeof tableSchema>;

export interface LiteralLogic { kind: 'literal'; text: string; type?: string }
export interface ContextLogic { kind: 'context'; entries: Array<{ id?: string; name: string; type?: string; logic: Logic }>; result?: Logic }
export interface InvocationLogic { kind: 'invocation'; function: string; bindings: Array<{ name: string; logic: Logic }> }
export interface ListLogic { kind: 'list'; items: Logic[] }
export interface RelationLogic { kind: 'relation'; columns: Array<{ name: string; type?: string }>; rows: string[][] }
export type Logic = DecisionTable | LiteralLogic | ContextLogic | InvocationLogic | ListLogic | RelationLogic;

export const logicSchema: z.ZodType<Logic> = z.lazy(() => z.union([
  tableSchema,
  z.object({ kind: z.literal('literal'), text, type: z.string().max(200).optional() }),
  z.object({ kind: z.literal('context'), entries: z.array(z.object({ id: id.optional(), name, type: z.string().max(200).optional(), logic: logicSchema })).max(200), result: logicSchema.optional() }),
  z.object({ kind: z.literal('invocation'), function: text, bindings: z.array(z.object({ name, logic: logicSchema })).max(60) }),
  z.object({ kind: z.literal('list'), items: z.array(logicSchema).max(500) }),
  z.object({ kind: z.literal('relation'), columns: z.array(z.object({ name, type: z.string().max(200).optional() })).min(1).max(60), rows: z.array(z.array(text)).max(2000) }),
])) as z.ZodType<Logic>;

export interface ItemDefinition {
  name: string;
  /** Base type (absent for a structure). */
  type?: string;
  collection?: boolean;
  allowedValues?: string;
  components?: ItemDefinition[];
  description?: string;
}
const itemDefinitionSchema: z.ZodType<ItemDefinition> = z.lazy(() => z.object({
  name, type: z.string().max(200).optional(), collection: z.boolean().optional(), allowedValues: text.optional(),
  components: z.array(itemDefinitionSchema).max(100).optional(), description: z.string().max(2000).optional(),
})) as z.ZodType<ItemDefinition>;

/** What a decision is about: decides which conduct rules publishing checks. */
export const DECISION_USES = ['credit', 'deposits', 'disputes', 'financial_crime', 'servicing', 'internal'] as const;
export type DecisionUse = (typeof DECISION_USES)[number];
export const CLASSIFICATIONS = ['public', 'internal', 'npi'] as const;

export const conductSchema = z.object({
  use: z.enum(DECISION_USES),
  /** Which results are adverse action, and the decision that gives the principal reasons for it. */
  adverse: z.object({ decision: z.string().min(1).max(240), values: z.array(z.string().min(1).max(200)).min(1).max(50), reasons: name }).optional(),
});
export type Conduct = z.infer<typeof conductSchema>;

export const decisionModelSchema = z.object({
  schemaVersion: z.literal('1').default('1'),
  name: z.string().min(1).max(200),
  description: z.string().max(5000).optional(),
  namespace: z.string().max(500).optional(),
  types: z.array(itemDefinitionSchema).max(200).default([]),
  inputs: z.array(z.object({
    id, name,
    type: z.string().max(200).default('Any'),
    description: z.string().max(2000).optional(),
    allowedValues: text.optional(),
    /** May be absent (null). Otherwise evaluating without it is an error, never a silent null. */
    optional: z.boolean().optional(),
    /** What the value is under the Gramm-Leach-Bliley Act: `npi` (nonpublic personal information), `public`, `internal`. */
    classification: z.enum(CLASSIFICATIONS).optional(),
    /** Why the law allows deciding on it, when it is an attribute the law is wary of (docs/compliance/us-florida.md). */
    justification: z.string().max(2000).optional(),
  })).max(200).default([]),
  knowledge: z.array(z.object({
    id, name,
    description: z.string().max(5000).optional(),
    parameters: z.array(z.object({ name, type: z.string().max(200).optional() })).max(30).default([]),
    type: z.string().max(200).optional(),
    requires: z.array(id).default([]),
    logic: logicSchema,
  })).max(100).default([]),
  /** Knowledge sources: the policies and regulations decisions come from. */
  sources: z.array(z.object({ id, name, description: z.string().max(2000).optional(), url: z.string().max(1000).optional() })).max(100).default([]),
  decisions: z.array(z.object({
    id, name,
    question: z.string().max(1000).optional(),
    description: z.string().max(5000).optional(),
    type: z.string().max(200).optional(),
    requires: z.object({
      inputs: z.array(id).default([]),
      decisions: z.array(id).default([]),
      knowledge: z.array(id).default([]),
      sources: z.array(id).default([]),
    }).default({}),
    logic: logicSchema,
  })).min(1).max(200),
  /** Examples the model must satisfy: run at every publish. */
  tests: z.array(z.object({
    id, name: z.string().min(1).max(200),
    inputs: z.record(z.string(), z.unknown()),
    /** Expected results by decision name. */
    expected: z.record(z.string(), z.unknown()),
  })).max(1000).default([]),
  /** The regulated use of the decision (lending, deposits…). */
  conduct: conductSchema.optional(),
  /** Notes on the diagram. */
  annotations: z.array(z.object({ id, text: z.string().max(2000), about: id.optional() })).max(100).optional(),
  /** Positions in the diagram. */
  layout: z.record(z.string(), z.object({ x: z.number(), y: z.number() })).optional(),
});
export type DecisionModel = z.infer<typeof decisionModelSchema>;
export type Decision = DecisionModel['decisions'][number];
export type InputData = DecisionModel['inputs'][number];
export type KnowledgeModel = DecisionModel['knowledge'][number];
export type DecisionTest = DecisionModel['tests'][number];

/** A problem found in a model. `error`s stop publishing. */
export interface Problem {
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
  /** The decision, input or knowledge model it is about. */
  element?: string;
  rule?: string;
  column?: string;
}
