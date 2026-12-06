import { describe, expect, test } from 'bun:test';
import { checkModel, compileModel, conductProblems, decisionModelSchema, evaluateModel, exportDmn, importDmn, type DecisionModel } from '../src';

/** A credit decision over `Income` and whatever else is asked. */
const credit = (change: (m: any) => void = () => undefined): DecisionModel => {
  const m: any = {
    name: 'Loan', inputs: [{ id: 'income', name: 'Income', type: 'number' }],
    conduct: { use: 'credit', adverse: { decision: 'Outcome', values: ['decline'], reasons: 'Principal Reasons' } },
    decisions: [
      { id: 'o', name: 'Outcome', type: 'string', requires: { inputs: ['income'] }, logic: { kind: 'literal', text: 'if Income < 1000 then "decline" else "approve"' } },
      { id: 'r', name: 'Principal Reasons', requires: { inputs: ['income'] }, logic: { kind: 'literal', text: 'if Income < 500 then ["income_insufficient"] else []' } },
    ],
    tests: [{ id: 't', name: 'declined', inputs: { Income: 100 }, expected: { Outcome: 'decline', 'Principal Reasons': ['income_insufficient'] } }],
  };
  change(m);
  return decisionModelSchema.parse(m);
};
const problems = (m: DecisionModel) => conductProblems(compileModel(m)).map((p) => `${p.severity}:${p.code}`);
const withInput = (name: string, extra: Record<string, unknown> = {}, use = 'credit') => credit((m) => {
  m.inputs.push({ id: 'x', name, type: 'Any', ...extra });
  if (use !== 'credit') m.conduct = { use };
});

describe('conduct', () => {
  test('a decision says what it is used for; only consumer uses are held to consumer rules', () => {
    expect(problems(credit((m) => { delete m.conduct; }))).toEqual(['error:use']);
    expect(problems(credit())).toEqual([]);
    expect(problems(withInput('Religion', {}, 'internal'))).toEqual([]);
  });

  test('prohibited bases of credit are refused, unless the permitted use is written down', () => {
    for (const name of ['Race', 'Applicant Age', 'Date of Birth', 'dateOfBirth', 'marital_status', 'Gender', 'National Origin', 'Public Assistance', 'Number of Children', 'Disability Income']) {
      expect(problems(withInput(name)), name).toContain('error:prohibited_basis');
      expect(problems(withInput(name, { justification: 'yes' })), name).toContain('error:prohibited_basis');
      expect(problems(withInput(name, { justification: 'Only to establish the capacity to contract' })), name).toEqual(['warning:permitted_use']);
    }
    for (const name of ['Average Balance', 'Mortgage Payment', 'Age of Oldest Account', 'Essex Branch', 'Package', 'Embrace', 'Trace Lines']) expect(problems(withInput(name)), name).toEqual([]);
    expect(problems(withInput('ZIP Code'))).toEqual(['warning:proxy']);
    expect(problems(withInput('SSN'))).toEqual(['error:identifier']);
  });

  test('Florida: opinions and religion decide nothing, whatever is written down; a PEP status is not an opinion', () => {
    for (const use of ['credit', 'deposits', 'financial_crime', 'disputes']) for (const name of ['Political Affiliation', 'Religious Beliefs', 'Social Credit Score']) {
      expect(problems(withInput(name, { justification: 'We really have a very good reason for it' }, use)), `${use} ${name}`).toContain('error:prohibited_basis');
    }
    expect(problems(withInput('PEP Status', {}, 'financial_crime'))).toEqual([]);
    expect(problems(withInput('Date of Birth', {}, 'deposits'))).toEqual([]);
  });

  test('members of structures count', () => {
    expect(problems(credit((m) => { m.types = [{ name: 'tPerson', components: [{ name: 'Sex', type: 'string' }] }]; m.inputs.push({ id: 'p', name: 'Applicants', type: 'list<tPerson>' }); }))).toContain('error:prohibited_basis');
  });

  test('credit declares its adverse action, its reasons and an example of it', () => {
    expect(problems(credit((m) => { delete m.conduct.adverse; }))).toEqual(['error:adverse']);
    expect(problems(credit((m) => { m.conduct.adverse.reasons = 'Nothing'; }))).toEqual(['error:adverse']);
    expect(problems(credit((m) => { m.tests = []; }))).toEqual(['error:adverse']);
  });

  test('adverse action without a reason is not a decision', () => {
    const compiled = compileModel(credit());
    expect(evaluateModel(compiled, { Income: 100 }, { decisions: ['Outcome'] }).results).toEqual({ Outcome: 'decline' });
    expect(() => evaluateModel(compiled, { Income: 700 }, { decisions: ['Outcome'] })).toThrow(/gives no reason/);
    expect(evaluateModel(compiled, { Income: 2000 }, { decisions: ['Outcome'] }).results).toEqual({ Outcome: 'approve' });
    // Examples see it too.
    const bad = credit((m) => m.tests.push({ id: 't2', name: 'unexplained', inputs: { Income: 700 }, expected: { Outcome: 'decline' } }));
    expect(checkModel(bad).publishable).toBe(false);
  });

  test('the rules travel in DMN files', () => {
    const m = credit((x) => { x.inputs.push({ id: 'dob', name: 'Date of Birth', type: 'date', classification: 'npi', justification: 'Only to establish the capacity to contract' }); x.annotations = [{ id: 'n1', text: 'See CP-12', about: 'o' }]; });
    const back = importDmn(exportDmn(m)).model;
    expect(back.conduct).toEqual(m.conduct!);
    expect(back.inputs.find((i) => i.name === 'Date of Birth')).toMatchObject({ classification: 'npi', justification: 'Only to establish the capacity to contract' });
    expect(back.annotations).toEqual(m.annotations!);
  });
});
