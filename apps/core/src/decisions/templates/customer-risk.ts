import { feel, model, table } from './build';

/**
 * Customer risk rating (CDD/AML): points that add up, overrides the law imposes (any: several may say the same), the
 * level of due diligence (priority), the documents to ask for in the order to ask for them (output order) and the date
 * of the next review.
 */
export const customerRisk = model({
  name: 'Customer risk rating',
  description: 'Money-laundering risk of a customer under the Bank Secrecy Act: score, legal overrides, due diligence, documents and next review.',
  conduct: { use: 'financial_crime' },
  sources: [
    { name: 'AML policy AML-1', description: 'Risk-based approach: factors and thresholds' },
    { name: 'OFAC programs', description: 'Blocked persons and comprehensively sanctioned countries (31 CFR chapter V)' },
    { name: 'BSA due diligence', description: 'CIP and CDD (31 CFR 1020.220, 1010.230); senior foreign political figures (1010.620)', url: 'https://www.ecfr.gov/current/title-31/subtitle-B/chapter-X' },
  ],
  inputs: [
    { name: 'Customer Type', type: 'string', allowedValues: '"individual", "company", "trust", "msb"', classification: 'npi', description: '"msb": money services business (31 CFR 1010.100(ff), Fla. Stat. ch. 560)' },
    { name: 'Country Risk', type: 'string', allowedValues: '"low", "medium", "high", "prohibited"', classification: 'npi', description: 'Where the customer does business; "prohibited": comprehensively sanctioned' },
    { name: 'PEP Status', type: 'string', allowedValues: '"none", "domestic", "foreign", "associate"', classification: 'npi', description: 'A public function or a close relation to one: never opinions or affiliations (Fla. Stat. 655.0323)' },
    { name: 'Sanctions Match', type: 'boolean', classification: 'npi', description: 'Confirmed by a person against the OFAC lists' },
    { name: 'Adverse Media', type: 'boolean', classification: 'npi' },
    { name: 'Products', type: 'list<string>', description: 'Products the customer asks for', classification: 'npi' },
    { name: 'Monthly Turnover', type: 'number', allowedValues: '>= 0', classification: 'npi' },
    { name: 'Channel', type: 'string', allowedValues: '"branch", "online", "introducer"', classification: 'internal' },
    { name: 'Ownership Layers', type: 'integer', allowedValues: '>= 0', optional: true, description: 'Legal entities only', classification: 'npi' },
    { name: 'Onboarding Date', type: 'date', classification: 'npi' },
  ],
  decisions: [
    {
      name: 'Product Risk', question: 'The riskiest product decides', needs: ['Products'],
      logic: table('C>', ['Products'], [{ name: 'Points', type: 'number' }], [
        ['-', '0', 'Every customer starts at zero'],
        ['list contains(?, "savings")', '2'],
        ['list contains(?, "checking account")', '5'],
        ['list contains(?, "trade finance")', '18'],
        ['list contains(?, "private banking")', '20'],
        ['list contains(?, "crypto")', '30'],
      ]),
    },
    {
      name: 'Risk Score', question: 'How many points, in total?', needs: ['Customer Type', 'Country Risk', 'PEP Status', 'Adverse Media', 'Monthly Turnover', 'Channel', 'Ownership Layers', 'Product Risk', 'AML policy AML-1'],
      logic: {
        kind: 'context',
        entries: [{
          name: 'factors', logic: table('C+', ['Customer Type', 'Country Risk', 'PEP Status', 'Adverse Media', 'Monthly Turnover', 'Channel', 'Ownership Layers'], [{ name: 'Points', type: 'number' }], [
            ['"trust"', '-', '-', '-', '-', '-', '-', '20'],
            ['"company"', '-', '-', '-', '-', '-', '-', '8'],
            ['"msb"', '-', '-', '-', '-', '-', '-', '10', 'Money services business'],
            ['-', '"medium"', '-', '-', '-', '-', '-', '10'],
            ['-', '"high"', '-', '-', '-', '-', '-', '30'],
            ['-', '-', '"domestic", "associate"', '-', '-', '-', '-', '25'],
            ['-', '-', '"foreign"', '-', '-', '-', '-', '40'],
            ['-', '-', '-', 'true', '-', '-', '-', '25'],
            ['-', '-', '-', '-', '[10000..50000)', '-', '-', '5'],
            ['-', '-', '-', '-', '>= 50000', '-', '-', '15'],
            ['-', '-', '-', '-', '-', '"introducer"', '-', '12'],
            ['-', '-', '-', '-', '-', '"online"', '-', '3'],
            ['-', '-', '-', '-', '-', '-', '>= 3', '15', 'Complex ownership'],
          ]),
        }],
        result: feel('factors + Product Risk'),
      },
      type: 'number',
    },
    {
      name: 'Legal Override', question: 'Does the law decide, whatever the score?', needs: ['Sanctions Match', 'Country Risk', 'PEP Status', 'OFAC programs', 'BSA due diligence'],
      logic: table('A', ['Sanctions Match', 'Country Risk', 'PEP Status'], [{ name: 'Rating', type: 'string', allowedValues: '"unacceptable", "high", "none"' }], [
        ['true', '-', '-', '"unacceptable"', 'Sanctions'],
        ['-', '"prohibited"', '-', '"unacceptable"', 'Country we may not serve'],
        ['false', 'not("prohibited")', '"foreign"', '"high"', 'Foreign politically exposed person'],
        ['false', '"high"', 'not("none")', '"high"', 'Any exposure in a high-risk country'],
        ['false', 'not("prohibited")', '"none"', '"none"'],
        ['false', '"low", "medium"', '"domestic", "associate"', '"none"'],
      ]),
    },
    {
      name: 'Risk Rating', needs: ['Legal Override', 'Risk Score'], question: 'The rating of the customer',
      logic: table('U', ['Legal Override', { expression: 'Risk Score', type: 'number' }], [{ name: 'Rating', type: 'string', allowedValues: '"unacceptable", "high", "medium", "low"' }], [
        ['"unacceptable"', '-', '"unacceptable"'],
        ['"high"', '-', '"high"'],
        ['"none"', '< 25', '"low"'],
        ['"none"', '[25..60)', '"medium"'],
        ['"none"', '>= 60', '"high"'],
      ]),
    },
    {
      name: 'Due Diligence', needs: ['Risk Rating', 'Customer Type', 'Adverse Media'], question: 'How deep do we look?',
      logic: table('P', ['Risk Rating', 'Customer Type', 'Adverse Media'], [{ name: 'Level', type: 'string', allowedValues: '"refuse", "enhanced", "standard", "simplified"' }], [
        ['"unacceptable"', '-', '-', '"refuse"'],
        ['"high"', '-', '-', '"enhanced"'],
        ['not("unacceptable")', '"trust"', '-', '"enhanced"', 'Trusts always'],
        ['-', '-', 'true', '"enhanced"'],
        ['"medium"', '-', '-', '"standard"'],
        ['"low"', '"individual"', '-', '"simplified"'],
        ['"low"', '"company", "msb"', '-', '"standard"'],
      ]),
    },
    {
      name: 'Required Documents', needs: ['Due Diligence', 'Customer Type', 'PEP Status'], question: 'What do we ask for, most important first?', type: 'list<string>',
      logic: table('O', ['Due Diligence', 'Customer Type', 'PEP Status'], [{ name: 'Document', type: 'string', allowedValues: '"identity", "proof_of_address", "company_registry", "msb_registration", "beneficial_owners", "trust_deed", "source_of_funds", "source_of_wealth"' }], [
        ['"enhanced"', '-', 'not("none")', '"source_of_wealth"'],
        ['"enhanced"', '-', '-', '"source_of_funds"'],
        ['"standard", "enhanced"', '"company", "msb"', '-', '"company_registry"'],
        ['not("refuse")', '"msb"', '-', '"msb_registration"', 'FinCEN registration and Florida license'],
        ['"standard", "enhanced"', '"company", "trust", "msb"', '-', '"beneficial_owners"', '25 % owners and one control person'],
        ['not("refuse")', '"trust"', '-', '"trust_deed"'],
        ['not("refuse")', '-', '-', '"identity"'],
        ['"standard", "enhanced"', '-', '-', '"proof_of_address"'],
      ]),
    },
    {
      name: 'Review Interval', needs: ['Risk Rating', 'PEP Status'], type: 'years and months duration',
      logic: table('U', ['Risk Rating', 'PEP Status'], [{ name: 'Interval', type: 'years and months duration' }], [
        ['"high"', '"none"', '@"P1Y"'], ['"high"', 'not("none")', '@"P6M"'], ['"medium"', '-', '@"P3Y"'], ['"low"', '-', '@"P5Y"'],
      ], { acceptGaps: { reason: 'Unacceptable customers are not onboarded: there is no next review' } }),
    },
    { name: 'Next Review', type: 'date', needs: ['Onboarding Date', 'Review Interval'], logic: feel('if Review Interval = null then null else Onboarding Date + Review Interval') },
  ],
  tests: [
    { name: 'A salaried client of a low-risk country', inputs: { 'Customer Type': 'individual', 'Country Risk': 'low', 'PEP Status': 'none', 'Sanctions Match': false, 'Adverse Media': false, Products: ['checking account'], 'Monthly Turnover': 3200, Channel: 'branch', 'Ownership Layers': null, 'Onboarding Date': '2025-02-10' }, expected: { 'Risk Rating': 'low', 'Due Diligence': 'simplified', 'Required Documents': ['identity'], 'Next Review': '2030-02-10' } },
    { name: 'A sanctions match is refused, even in a prohibited country too', inputs: { 'Customer Type': 'company', 'Country Risk': 'prohibited', 'PEP Status': 'none', 'Sanctions Match': true, 'Adverse Media': true, Products: [], 'Monthly Turnover': 0, Channel: 'online', 'Ownership Layers': 1, 'Onboarding Date': '2025-02-10' }, expected: { 'Risk Rating': 'unacceptable', 'Due Diligence': 'refuse', 'Required Documents': [], 'Next Review': null } },
  ],
});
