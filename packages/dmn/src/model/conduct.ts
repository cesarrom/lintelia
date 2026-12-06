import type { CompiledModel } from './compile';
import { normalizeName } from '../feel/lexer';
import type { DecisionUse, ItemDefinition, Problem } from './schema';

/**
 * Conduct rules of United States consumer financial law, federal and Florida, as far as a decision model can be
 * checked for them (docs/compliance/us-florida.md):
 *
 *  - the Equal Credit Opportunity Act (Regulation B, 12 CFR 1002.4 and 1002.6) bars deciding on credit on a prohibited
 *    basis; age and income from public assistance may only be used in narrow ways, which have to be written down;
 *  - Fla. Stat. 655.0323 bars financial institutions from deciding on a person's political opinions, speech or
 *    affiliations, or religion;
 *  - adverse action on credit comes with its principal reasons (12 CFR 1002.9; 15 U.S.C. 1681m).
 *
 * A model is read by its names: this finds the honest mistake and makes the rest a matter of record. It does not replace
 * a fair-lending review of the outcomes.
 */
interface Attribute { label: string; pattern: RegExp; rule: string }

const words = (source: string) => new RegExp(`(?:^| )(?:${source})(?: |$)`);

/** Never, whoever explains it. */
const FORBIDDEN: Attribute[] = [
  { label: 'political opinion, speech or affiliation', pattern: words('politic(?:s|al) (?:opinions?|views?|beliefs?|affiliations?|part(?:y|ies)|speech|donations?|contributions?)|party affiliation|voter registration|union membership'), rule: 'Fla. Stat. 655.0323' },
  { label: 'religion', pattern: words('religions?|religious(?: \\w+)?|faith|church|creed'), rule: 'Fla. Stat. 655.0323 and 12 CFR 1002.4' },
  { label: 'social credit score', pattern: words('social credit(?: score)?|esg score'), rule: 'Fla. Stat. 655.0323' },
];
/** Prohibited bases of Regulation B: an error unless the permitted use is written down. */
const PROHIBITED: Attribute[] = [
  { label: 'race or color', pattern: words('race|racial(?: \\w+)?|skin colou?r|colou?r|ethnicity|ethnic(?: \\w+)?'), rule: '12 CFR 1002.4' },
  { label: 'national origin', pattern: words('national origin|nationality|country of birth|birth ?place|place of birth|accent|native language'), rule: '12 CFR 1002.4' },
  { label: 'sex', pattern: words('sex|gender|pronouns|sexual orientation|pregnan(?:t|cy)|maternity|child ?bearing'), rule: '12 CFR 1002.4 and 1002.6(b)(3)' },
  { label: 'marital or family status', pattern: words('marital status|married|divorced|widow(?:ed)?|spouse(?: \\w+)?|familial status|number of children|children'), rule: '12 CFR 1002.4 and 1002.6(b)(8)' },
  { label: 'age', pattern: words('age(?! of (?:\\w+ ){0,2}(?:account|tradeline|file|loan|debt|business))|date of birth|birth ?date|dob|year of birth|senior citizen|elderly'), rule: '12 CFR 1002.6(b)(2)' },
  { label: 'income from public assistance', pattern: words('public assistance|welfare|food stamps|snap(?: benefits?)?|medicaid|unemployment benefits?|social security income|ssi|disability (?:income|benefits?)'), rule: '12 CFR 1002.6(b)(2) and (5)' },
  { label: 'exercise of consumer credit rights', pattern: words('complaints? filed|cfpb complaints?|credit rights'), rule: '12 CFR 1002.2(z)' },
  { label: 'disability or health', pattern: words('disabilit(?:y|ies)|handicap(?:ped)?|medical(?: \\w+)?|health(?: \\w+)?|diagnosis'), rule: '12 CFR 1022.30 and the Fair Housing Act' },
];
/** Not prohibited, but known to stand for something that is. */
const PROXIES: Attribute[] = [
  { label: 'where people live', pattern: words('zip(?: code)?|postal code|post ?code|neighbou?rhood|census tract|county'), rule: 'redlining (12 CFR 1002.4(b))' },
  { label: 'language', pattern: words('language|preferred language'), rule: '12 CFR 1002.4' },
  { label: 'names', pattern: words('first name|last name|surname|full name|maiden name'), rule: '12 CFR 1002.4' },
  { label: 'citizenship', pattern: words('citizenship|immigration status|visa type'), rule: '12 CFR 1002.6(b)(7) and 42 U.S.C. 1981' },
];
const IDENTIFIERS = words('ssn|social security number|tax id(?:entification)? number|driver s license number|passport number');

const CONSUMER_USES: DecisionUse[] = ['credit', 'deposits', 'disputes', 'servicing', 'financial_crime'];
/** Codes of the problems below. */
export const CONDUCT_CODES = ['use', 'adverse', 'prohibited_basis', 'proxy', 'identifier', 'permitted_use'] as const;

const normal = (text: string) => text.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Names an input gives access to: its own and, for a structure, those of its members. */
function namesOf(name: string, type: string, types: ItemDefinition[]): string[] {
  const bare = type.replace(/^list<(.*)>$/i, '$1').trim();
  const out = [name];
  const visit = (item: ItemDefinition | undefined, depth: number) => { for (const c of item?.components ?? []) { out.push(c.name); if (depth < 5) { visit(c, depth + 1); visit(types.find((t) => t.name === c.type), depth + 1); } } };
  visit(types.find((t) => t.name === bare), 0);
  return out;
}

/** What the law says about deciding this way. Errors stop publishing; `permitted_use` is for the approver to read. */
export function conductProblems(compiled: CompiledModel): Problem[] {
  const { model } = compiled;
  const problems: Problem[] = [];
  const add = (severity: Problem['severity'], code: (typeof CONDUCT_CODES)[number], message: string, element?: string) => problems.push({ severity, code, message, element });
  const use = model.conduct?.use;
  if (!use) {
    add('error', 'use', 'Say what this decision is used for: the law it has to follow depends on it');
    return problems;
  }
  if (!CONSUMER_USES.includes(use)) return problems;

  for (const input of model.inputs) {
    const names = namesOf(input.name, input.type, model.types).map(normal);
    const hit = (list: Attribute[]) => list.find((a) => names.some((n) => a.pattern.test(n)));
    const forbidden = hit(FORBIDDEN);
    if (forbidden) { add('error', 'prohibited_basis', `The input "${input.name}" is about ${forbidden.label}: a financial institution may not decide on it (${forbidden.rule})`, input.id); continue; }
    const prohibited = use === 'financial_crime' ? undefined : hit(PROHIBITED);
    // Age only matters to credit; the other bases to every decision about a consumer.
    if (prohibited && (use === 'credit' || prohibited.label !== 'age')) {
      const why = input.justification?.trim() ?? '';
      if (why.length < 20) add('error', 'prohibited_basis', `The input "${input.name}" is about ${prohibited.label}, which may not decide on ${use === 'credit' ? 'credit' : 'a consumer'} (${prohibited.rule}): remove it, or write down the use the law permits`, input.id);
      else add('warning', 'permitted_use', `The input "${input.name}" is about ${prohibited.label} (${prohibited.rule}). Permitted use: ${why}`, input.id);
    }
    const proxy = use === 'credit' ? hit(PROXIES) : undefined;
    if (proxy) {
      const why = input.justification?.trim() ?? '';
      add('warning', 'proxy', `The input "${input.name}" (${proxy.label}) can stand for a prohibited basis: ${proxy.rule}${why ? `. Written down: ${why}` : ''}`, input.id);
    }
    if (names.some((n) => IDENTIFIERS.test(n))) add('error', 'identifier', `The input "${input.name}" identifies a person: a decision never needs the number itself`, input.id);
  }

  const adverse = model.conduct?.adverse;
  if (use === 'credit' && !adverse) add('error', 'adverse', 'Say which results are adverse action, and which decision gives the principal reasons for it (12 CFR 1002.9)');
  if (adverse && !compiled.adverse) {
    const [decision] = adverse.decision.split('.');
    const has = (name: string) => [...compiled.decisions.values()].some((d) => d.name === normalizeName(name));
    if (!has(adverse.decision) && !has(decision)) add('error', 'adverse', `There is no decision "${adverse.decision}" to tell adverse action by`);
    if (!has(adverse.reasons)) add('error', 'adverse', `There is no decision "${adverse.reasons}" to give the principal reasons of adverse action`);
  }
  if (use === 'credit' && adverse && compiled.adverse && !model.tests.some((t) => { const v = expectedAt(t.expected, adverse.decision); return v !== undefined && adverse.values.includes(String(v)); })) {
    add('error', 'adverse', `Add an example that ends in adverse action (${adverse.values.join(', ')}), with the reasons it gives`);
  }
  return problems;
}

function expectedAt(expected: Record<string, unknown>, path: string): unknown {
  for (const [name, value] of Object.entries(expected)) {
    if (normalizeName(name) === normalizeName(path)) return value;
    const dot = path.lastIndexOf('.');
    if (dot > 0 && normalizeName(name) === normalizeName(path.slice(0, dot)) && value && typeof value === 'object') return (value as Record<string, unknown>)[path.slice(dot + 1)];
  }
  return undefined;
}
