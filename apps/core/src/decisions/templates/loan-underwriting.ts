import { context, feel, model, table } from './build';

/**
 * Personal loan underwriting in Florida: is the applicant eligible, at what rate (never above what the state allows),
 * can they afford it, who decides, and the principal reasons when they are declined. Decimal money (the instalment is a
 * compound-interest formula rounded to the cent), a thin-file path (no score), adjustments that add up (collect, sum).
 *
 * Regulation B shapes it: age only establishes the capacity to contract; income counts the same whether it comes from
 * a job, retirement or public assistance; a low score is explained by the factors of the consumer report, not by "the
 * score"; declining without a reason is impossible (`conduct`).
 */
export const loanUnderwriting = model({
  name: 'Personal loan underwriting',
  description: 'Eligibility, price, affordability, authority and principal reasons of a personal loan application in Florida.',
  conduct: { use: 'credit', adverse: { decision: 'Outcome', values: ['decline'], reasons: 'Principal Reasons' } },
  sources: [
    { name: 'Credit policy CP-12', description: 'Retail credit policy: score bands, pricing grid, affordability limits' },
    { name: 'Delegated authorities DA-3', description: 'Who may approve which amounts' },
    { name: 'Regulation B', description: 'Equal Credit Opportunity Act: 12 CFR 1002.6 (evaluation), 1002.9 (notices and reasons)', url: 'https://www.ecfr.gov/current/title-12/chapter-X/part-1002' },
    { name: 'Florida rate limits', description: 'Fla. Stat. 516.031 (consumer finance loans) and 687.02 (18 % simple interest otherwise)', url: 'https://www.flsenate.gov/Laws/Statutes/2024/516.031' },
  ],
  inputs: [
    { name: 'Requested Amount', type: 'number', allowedValues: '[500..150000]', classification: 'npi' },
    { name: 'Term Months', type: 'integer', allowedValues: '[6..84]', classification: 'npi' },
    { name: 'Annual Income', type: 'number', allowedValues: '>= 0', classification: 'npi', description: 'From every source the applicant asks us to count, all at the same weight' },
    { name: 'Monthly Obligations', type: 'number', allowedValues: '>= 0', classification: 'npi', description: 'Rent or mortgage and the instalments of other debts' },
    { name: 'Credit Score', type: 'integer', allowedValues: '[300..850]', optional: true, classification: 'npi', description: 'Absent for applicants the bureau does not know (thin file)' },
    { name: 'Score Factors', type: 'list<string>', classification: 'npi', description: 'Key factors of the consumer report, most important first (15 U.S.C. 1681g(f)); empty without a score' },
    { name: 'Income Source', type: 'string', allowedValues: '"employed", "self-employed", "other income", "none"', classification: 'npi', description: '"other income": retirement, benefits, support or investments, treated like a salary (12 CFR 1002.6(b)(5))' },
    { name: 'Date of Birth', type: 'date', classification: 'npi', justification: 'Only to establish the legal capacity to contract at 18 (12 CFR 1002.6(b)(1), Fla. Stat. 743.07). Age never lowers the outcome or raises the price.' },
    { name: 'Application Date', type: 'date', classification: 'internal', description: 'The day the application is decided on: recorded, so the decision can be replayed' },
  ],
  knowledge: [{
    name: 'Instalment', description: 'Constant monthly payment of an amortized loan, to the cent',
    parameters: [['principal', 'number'], ['annual rate', 'number'], ['months', 'number']], type: 'number',
    logic: feel('if annual rate = 0 then decimal(principal / months, 2) else decimal(principal * (annual rate / 1200) / (1 - (1 + annual rate / 1200) ** -months), 2)'),
  }],
  decisions: [
    { name: 'Capacity To Contract', type: 'boolean', question: 'Is the applicant of legal age?', needs: ['Date of Birth', 'Application Date', 'Regulation B'], logic: feel('years and months duration(Date of Birth, Application Date).years >= 18') },
    {
      name: 'Credit Band', question: 'Which band of the credit policy is the applicant in?', needs: ['Credit Score', 'Credit policy CP-12'],
      logic: table('U', ['Credit Score'], [{ name: 'Credit Band', type: 'string', allowedValues: '"A", "B", "C", "D", "E", "THIN"' }], [
        ['[760..850]', '"A"'], ['[700..760)', '"B"'], ['[640..700)', '"C"'], ['[560..640)', '"D"'], ['[300..560)', '"E"'], ['null', '"THIN"', 'The bureau does not know the applicant'],
      ]),
    },
    {
      name: 'Ineligibility Reasons', question: 'Why can we not lend at all?', needs: ['Capacity To Contract', 'Income Source', 'Credit Band', 'Annual Income'],
      logic: table('C', ['Capacity To Contract', 'Income Source', 'Credit Band', 'Annual Income'], [{ name: 'Reason', type: 'string' }], [
        ['false', '-', '-', '-', '"not_of_legal_age"'],
        ['-', '"none"', '-', '-', '"unable_to_verify_income"'],
        ['-', '-', '"E"', '-', '"credit_history"', 'Explained by the factors of the consumer report'],
        ['-', '-', '-', '< 12000', '"income_insufficient"'],
      ]),
    },
    {
      name: 'Base Rate', question: 'What does the pricing grid say?', needs: ['Credit Band', 'Term Months', 'Credit policy CP-12'],
      logic: table('U', ['Credit Band', 'Term Months'], [{ name: 'Rate', type: 'number' }], [
        ['"A"', '<= 36', '4.9'], ['"A"', '> 36', '5.4'],
        ['"B"', '<= 36', '6.4'], ['"B"', '> 36', '7.1'],
        ['"C"', '<= 36', '9.2'], ['"C"', '> 36', '10.4'],
        ['"D"', '<= 36', '13.9'], ['"D"', '> 36', '15.6'],
        ['"E"', '-', '24.9', 'Never offered: only shows what it would cost'], ['"THIN"', '-', '14.9'],
      ]),
    },
    {
      name: 'Rate Adjustment', question: 'What is added or taken off?', needs: ['Requested Amount', 'Income Source', 'Annual Income', 'Credit Band'],
      logic: table('C+', ['Requested Amount', 'Income Source', 'Annual Income', 'Credit Band'], [{ name: 'Points', type: 'number' }], [
        ['< 2000', '-', '-', '-', '1.5', 'Small ticket'],
        ['> 50000', '-', '-', '-', '0.35', 'Large exposure'],
        ['-', '"self-employed"', '-', '-', '0.75', 'Income that varies'],
        ['-', '-', '>= 80000', '"A", "B"', '-0.4', 'Preferred customer'],
      ]),
    },
    {
      name: 'Florida Rate Cap', question: 'What is the most the state allows?', needs: ['Requested Amount', 'Florida rate limits'],
      logic: table('U', ['Requested Amount'], [{ name: 'Cap', type: 'number' }], [
        ['<= 10000', '36'], ['(10000..20000]', '30', 'The whole loan at the lower tier: never above what the tiers add up to'], ['(20000..25000]', '24'], ['> 25000', '18', 'Fla. Stat. 687.02: general usury limit up to $500,000'],
      ]),
    },
    { name: 'Offered Rate', type: 'number', needs: ['Base Rate', 'Rate Adjustment', 'Florida Rate Cap'], logic: feel('min(Base Rate + Rate Adjustment, Florida Rate Cap)') },
    { name: 'Monthly Instalment', type: 'number', needs: ['Instalment', 'Requested Amount', 'Offered Rate', 'Term Months'], logic: feel('Instalment(principal: Requested Amount, annual rate: Offered Rate, months: Term Months)') },
    { name: 'Debt To Income', type: 'number', question: 'How much of the monthly income do all debts take?', needs: ['Monthly Obligations', 'Monthly Instalment', 'Annual Income'], logic: feel('if Annual Income = 0 then 9.9999 else min(9.9999, decimal((Monthly Obligations + Monthly Instalment) * 12 / Annual Income, 4))') },
    {
      name: 'Affordability', question: 'Can they afford it?', needs: ['Debt To Income', 'Credit policy CP-12'],
      logic: table('U', ['Debt To Income'], [{ name: 'Affordability', type: 'string', allowedValues: '"comfortable", "stretched", "excessive"' }], [['<= 0.40', '"comfortable"'], ['(0.40..0.55]', '"stretched"'], ['> 0.55', '"excessive"']]),
    },
    {
      name: 'Outcome', question: 'Approve, decline, or have a person decide?', needs: ['Ineligibility Reasons', 'Affordability', 'Credit Band', 'Credit policy CP-12'],
      logic: table('P', [{ label: 'Reasons against', expression: 'count(Ineligibility Reasons)', type: 'integer', allowedValues: '>= 0' }, 'Affordability', 'Credit Band'], [{ name: 'Outcome', type: 'string', allowedValues: '"decline", "refer", "approve"' }], [
        ['> 0', '-', '-', '"decline"', 'Not eligible'],
        ['-', '"excessive"', '-', '"decline"', 'Not affordable'],
        ['-', '"stretched"', '-', '"refer"', 'Stretched'],
        ['-', '-', '"THIN"', '"refer"', 'A person looks at thin files'],
        ['-', '-', '"D"', '"refer"'],
        ['-', '"comfortable"', '"A", "B", "C", "E"', '"approve"'],
      ]),
    },
    {
      name: 'Principal Reasons', type: 'list<string>', question: 'What do we tell an applicant we decline? At most four, specific (12 CFR 1002.9(b)(2))', needs: ['Ineligibility Reasons', 'Affordability', 'Credit Band', 'Score Factors', 'Regulation B'],
      logic: context({
        all: 'concatenate(Ineligibility Reasons[item != "credit_history"], if Credit Band = "E" then Score Factors else [], if Affordability = "excessive" then ["obligations_excessive"] else [])',
      }, 'if count(all) > 4 then sublist(all, 1, 4) else all'),
    },
    {
      name: 'Authority', question: 'Who may sign it off?', needs: ['Outcome', 'Requested Amount', 'Credit Band', 'Delegated authorities DA-3'],
      logic: table('F', ['Outcome', 'Requested Amount', 'Credit Band'], [{ name: 'role', type: 'string' }, { name: 'four eyes', type: 'boolean' }], [
        ['"decline"', '-', '-', '"none"', 'false'],
        ['"approve"', '<= 25000', '-', '"automatic"', 'false'],
        ['-', '> 100000', '-', '"senior_reviewer"', 'true', 'Two senior reviewers'],
        ['-', '> 50000', '"C", "D", "THIN"', '"senior_reviewer"', 'true'],
        ['-', '> 50000', '-', '"senior_reviewer"', 'false'],
        ['-', '-', '-', '"reviewer"', 'false'],
      ]),
    },
  ],
  tests: [
    { name: 'A good salary and a good score: approved at once', inputs: { 'Requested Amount': 12000, 'Term Months': 36, 'Annual Income': 54000, 'Monthly Obligations': 900, 'Credit Score': 780, 'Score Factors': [], 'Income Source': 'employed', 'Date of Birth': '1988-04-12', 'Application Date': '2025-03-01' }, expected: { Outcome: 'approve', 'Monthly Instalment': 359.11, Authority: { role: 'automatic', 'four eyes': false } } },
    { name: 'A low score: declined for the factors of the report', inputs: { 'Requested Amount': 5000, 'Term Months': 24, 'Annual Income': 45000, 'Monthly Obligations': 100, 'Credit Score': 540, 'Score Factors': ['delinquent_obligations', 'too_many_inquiries'], 'Income Source': 'employed', 'Date of Birth': '1990-01-01', 'Application Date': '2025-03-01' }, expected: { Outcome: 'decline', 'Principal Reasons': ['delinquent_obligations', 'too_many_inquiries'] } },
    { name: 'A low score nobody can explain is not a decision', inputs: { 'Requested Amount': 5000, 'Term Months': 24, 'Annual Income': 45000, 'Monthly Obligations': 100, 'Credit Score': 540, 'Score Factors': [], 'Income Source': 'employed', 'Date of Birth': '1990-01-01', 'Application Date': '2025-03-01' }, expected: { Outcome: { error: 'adverse_without_reasons' } } },
    { name: 'Retired on Social Security: as good as a salary, at any age', inputs: { 'Requested Amount': 12000, 'Term Months': 36, 'Annual Income': 54000, 'Monthly Obligations': 900, 'Credit Score': 780, 'Score Factors': [], 'Income Source': 'other income', 'Date of Birth': '1941-04-12', 'Application Date': '2025-03-01' }, expected: { Outcome: 'approve', 'Monthly Instalment': 359.11 } },
    { name: 'A thin file goes to a person', inputs: { 'Requested Amount': 4000, 'Term Months': 24, 'Annual Income': 30000, 'Monthly Obligations': 300, 'Credit Score': null, 'Score Factors': [], 'Income Source': 'employed', 'Date of Birth': '2003-06-01', 'Application Date': '2025-03-01' }, expected: { Outcome: 'refer', 'Credit Band': 'THIN' } },
  ],
});
