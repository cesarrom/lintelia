/**
 * The second and third published versions of each scenario's policy, as edits of the model (what a policy owner would
 * type in the table editor). `oracle.py` holds the same three versions written independently.
 */
type Model = any;

const decision = (m: Model, name: string) => {
  const found = m.decisions.find((d: any) => d.name === name);
  if (!found) throw new Error(`no decision ${name}`);
  return found;
};
/** The table of a decision (or of the first entry of its context). */
const tableOf = (m: Model, name: string) => { const l = decision(m, name).logic; return l.kind === 'context' ? l.entries[0].logic : l; };
const cell = (table: any, find: (rule: any) => boolean, change: (rule: any) => void) => {
  const rules = table.rules.filter(find);
  if (!rules.length) throw new Error('no such rule');
  rules.forEach(change);
};
/** Replace a text in the conditions of a table, everywhere it appears. */
const replace = (table: any, column: number, from: string, to: string) => {
  let n = 0;
  for (const rule of table.rules) if (rule.when[column] === from) { rule.when[column] = to; n += 1; }
  if (!n) throw new Error(`no cell "${from}"`);
};

export const POLICY_CHANGES: Record<string, { v2: (model: Model) => Model; v3: (model: Model) => Model }> = {
  'loan-underwriting': {
    v2: (source) => {
      const m = structuredClone(source);
      cell(tableOf(m, 'Base Rate'), (r) => r.when[0] === '"THIN"', (r) => { r.then[0] = '15.9'; });
      const affordability = tableOf(m, 'Affordability');
      replace(affordability, 0, '> 0.55', '> 0.50');
      replace(affordability, 0, '(0.40..0.55]', '(0.36..0.50]');
      replace(affordability, 0, '<= 0.40', '<= 0.36');
      replace(tableOf(m, 'Authority'), 1, '<= 25000', '<= 15000');
      return m;
    },
    v3: (source) => {
      const m = structuredClone(source);
      const band = tableOf(m, 'Credit Band');
      replace(band, 0, '[760..850]', '[740..850]');
      replace(band, 0, '[700..760)', '[700..740)');
      replace(tableOf(m, 'Ineligibility Reasons'), 3, '< 12000', '< 15000');
      return m;
    },
  },
  'customer-risk': {
    v2: (source) => {
      const m = structuredClone(source);
      cell(tableOf(m, 'Risk Score'), (r) => r.when[1] === '"high"', (r) => { r.then[0] = '35'; });
      const rating = tableOf(m, 'Risk Rating');
      replace(rating, 1, '< 25', '< 20');
      replace(rating, 1, '[25..60)', '[20..60)');
      return m;
    },
    v3: (source) => {
      const m = structuredClone(source);
      cell(tableOf(m, 'Risk Score'), (r) => r.when[3] === 'true', (r) => { r.then[0] = '40'; });
      tableOf(m, 'Due Diligence').rules.push({ id: 'r_msb', when: ['not("unacceptable")', '"msb"', '-'], then: ['"enhanced"'], annotation: 'Money services businesses, since v3' });
      cell(tableOf(m, 'Review Interval'), (r) => r.when[0] === '"high"' && r.when[1] === '"none"', (r) => { r.then[0] = '@"P9M"'; });
      return m;
    },
  },
  'card-dispute': {
    v2: (source) => {
      const m = structuredClone(source);
      cell(tableOf(m, 'Time Limit'), (r) => r.when[0] === '"cancelled"', (r) => { r.then[0] = '90'; });
      cell(tableOf(m, 'Deadlines'), (r) => r.then[0] === '10', (r) => { r.then[0] = '5'; });
      // The examples of the template that say day 61 is late and credit takes ten days no longer hold.
      m.tests = m.tests.filter((t: any) => !/Day 61/.test(t.name));
      m.tests.forEach((t: any) => { if (t.expected['Credit Due']) t.expected['Credit Due'] = '2025-02-06'; });
      return m;
    },
    v3: (source) => {
      const m = structuredClone(source);
      replace(tableOf(m, 'Route'), 2, '<= 50', '<= 30');
      replace(tableOf(m, 'Signals'), 0, '>= 3', '>= 2');
      return m;
    },
  },
};
