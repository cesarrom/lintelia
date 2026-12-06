import { describe, expect, test } from 'bun:test';
import { checkAnswers, formFields, formPages } from '@repo/lintelia/utilities';
import { adverseActionNotice, reasonsProblem } from '../src/compliance/adverse-action';

describe('adverse action (12 CFR 1002.9, 15 U.S.C. 1681m)', () => {
  const base = { creditor: { name: 'Bank of Tampa Bay' }, applicant: 'Ada Declined', reference: 'C-1', reasons: ['income_insufficient', 'Too few deposits'], regulator: 'cfpb', issuedAt: new Date('2026-03-05T15:00:00Z') };
  test('says who, what, the principal reasons in the words of the sample forms, and the applicant\'s rights', () => {
    const { body } = adverseActionNotice(base);
    for (const text of ['Bank of Tampa Bay', 'March 5, 2026', 'Income insufficient for amount of credit requested', 'Too few deposits', 'Equal Credit Opportunity Act', 'Bureau of Consumer Financial Protection']) expect(body).toContain(text);
    expect(body).not.toContain('consumer report');
  });
  test('a report that was used is disclosed: the agency, the free copy, the score and its factors', () => {
    const { body } = adverseActionNotice({ ...base, report: { agency: 'Example Bureau', phone: '1-800-555-0100', score: 540, scoreDate: '2026-03-01', range: '300 to 850', factors: ['too_many_inquiries'] } });
    for (const text of ['Example Bureau', 'unable to supply specific reasons', 'free copy', '60 days', 'dispute', 'Your credit score: 540', '300 to 850', 'Number of recent inquiries']) expect(body).toContain(text);
  });
  test('four reasons at most, and none that says nothing', () => {
    expect(adverseActionNotice({ ...base, reasons: ['a1', 'b2', 'c3', 'd4', 'e5'] }).body).not.toContain('e5');
    expect(reasonsProblem([])).toContain('principal reasons');
    for (const empty of ['credit score too low', 'Internal policy', 'Did not meet our standards', 'credit_history']) expect(reasonsProblem([empty]), empty).toContain('not a reason');
    expect(reasonsProblem(['obligations_excessive'])).toBeNull();
  });
});

describe('answers of a form', () => {
  const c = (id: string, type: string, extra: Record<string, unknown> = {}) => ({ id, type, config: { type, propertyName: id, label: id, required: true, ...extra } });
  const form = { components: [
    c('name', 'text', { validation: { minLength: 3, pattern: '^[A-Z]' } }), c('mail', 'email'), c('since', 'date', { validation: { minDate: '2000-01-01' } }), { id: 'p', type: 'pageSeparator', config: { title: 'Two' } },
    c('pay', 'number', { validation: { min: 10, precision: 2 } }), c('kind', 'select', { source: { type: 'static', options: [{ label: 'A', value: 'a' }] } }), c('many', 'multiselect', { required: false, maxSelect: 1, source: { type: 'static', options: [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }] } }), c('ok', 'checkbox'),
  ] };
  test('fields and pages', () => {
    expect(formFields(form).map((f) => f.name)).toEqual(['name', 'mail', 'since', 'pay', 'kind', 'many', 'ok']);
    expect(formPages(form).map((p) => [p.title, p.components.length])).toEqual([[null, 3], ['Two', 4]]);
  });
  test('what is accepted is kept, numbers as numbers, nothing else', () => {
    expect(checkAnswers(form, { name: 'Ada', mail: 'a@b.co', since: '2020-02-29', pay: '12.50', kind: 'a', many: ['b'], ok: true, planted: 'x', __proto__: { a: 1 } })).toEqual({ errors: {}, answers: { name: 'Ada', mail: 'a@b.co', since: '2020-02-29', pay: 12.5, kind: 'a', many: ['b'], ok: true } });
  });
  test('what is not is explained, field by field', () => {
    expect(checkAnswers(form, { name: 'ad', mail: 'nope', since: '1999-12-31', pay: 9.999, kind: 'z', many: ['a', 'b'], ok: false }).errors).toEqual({ name: 'At least 3 characters', mail: 'Enter an e-mail address', since: 'Not before 2000-01-01', pay: 'At least 10', kind: 'Choose from the list', many: 'Choose at most 1', ok: 'Please confirm to continue' });
    expect(checkAnswers(form, {}).errors).toMatchObject({ name: 'Required', ok: 'Please confirm to continue' });
  });
});
