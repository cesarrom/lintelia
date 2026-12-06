import type { CatalogModel } from '../../../decisions/types';

/** What can be branched on: decisions whose values are known, and members of results. */
export const outcomesOf = (m: CatalogModel) => m.decisions.flatMap((d) => (d.outputs.length > 1
  ? d.outputs.map((o) => ({ decision: d.name, path: `${d.name}.${o.name}`, values: o.values })) : [{ decision: d.name, path: d.name, values: d.outputs[0]?.values ?? null }]));

const flat = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** "Requested Amount" ↔ input.requestedAmount / input.amount */
export function guessInput(name: string, workflowInputs: string[]): string {
  const words = name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const found = workflowInputs.find((i) => flat(i) === words.join('')) ?? workflowInputs.find((i) => words.includes(flat(i)) && flat(i).length > 3) ?? workflowInputs.find((i) => words.every((w) => flat(i).includes(w)));
  return found ? `= input.${found}` : '';
}

export const matchInputs = (model: CatalogModel, workflowInputs: string[], needed: Set<string>, current: Record<string, unknown> = {}) =>
  Object.fromEntries(model.inputs.filter((i) => needed.has(i.name)).map((i) => [i.name, current[i.name] ?? guessInput(i.name, workflowInputs)]).filter(([, v]) => v !== ''));

/** `annualIncome` → `Annual Income`. */
export const spaced = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim().replace(/\b\p{L}/gu, (c) => c.toUpperCase());
/** A workflow's type as a type of FEEL. */
export const feelType = (type: string | undefined) => ({ string: 'string', text: 'string', number: 'number', integer: 'number', boolean: 'boolean', date: 'date', array: 'list<string>' } as Record<string, string>)[type ?? ''] ?? 'Any';
