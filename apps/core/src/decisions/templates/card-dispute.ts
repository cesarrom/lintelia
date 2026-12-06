import { feel, model, table } from './build';

/**
 * Card dispute intake: is it in time (60 calendar days from the statement by law, longer where the card network allows
 * it), what the client can be liable for (the lowest cap wins), how much to credit while we investigate and by when,
 * what may help (in rule order) and which team handles it.
 *
 * Debit cards follow Regulation E (12 CFR 1005.6 and 1005.11), credit cards Regulation Z (12 CFR 1026.12 and 1026.13).
 * Suspicion changes who investigates, never the client's liability, the credit or the deadlines.
 */
export const cardDispute = model({
  name: 'Card dispute triage',
  description: 'Time limits, client liability, provisional credit, deadlines and routing of a disputed card payment under Regulations E and Z.',
  conduct: { use: 'disputes' },
  sources: [
    { name: 'Regulation E', description: 'Debit cards: liability tiers (12 CFR 1005.6), error resolution (1005.11)', url: 'https://www.ecfr.gov/current/title-12/chapter-X/part-1005' },
    { name: 'Regulation Z', description: 'Credit cards: $50 liability (12 CFR 1026.12), billing errors (1026.13)', url: 'https://www.ecfr.gov/current/title-12/chapter-X/part-1026' },
    { name: 'Network rules', description: 'Dispute windows of the card networks, longer than the law' },
    { name: 'Dispute procedure DP-7', description: 'Deadlines and thresholds of the institution, never beyond those of the law' },
  ],
  inputs: [
    { name: 'Statement Date', type: 'date', classification: 'npi', description: 'When the first statement showing the payment was sent' },
    { name: 'Dispute Date', type: 'date', classification: 'npi', description: 'When the client told us, by any means' },
    { name: 'Amount', type: 'number', allowedValues: '> 0', classification: 'npi' },
    { name: 'Card Type', type: 'string', allowedValues: '"debit", "credit"', classification: 'npi' },
    { name: 'Reason', type: 'string', allowedValues: '"unauthorized", "not received", "not as described", "duplicate", "cancelled"', classification: 'npi' },
    { name: 'Point Of Sale', type: 'boolean', classification: 'npi', description: 'A point-of-sale debit card payment, or one initiated outside a state' },
    { name: 'Days To Report', type: 'integer', allowedValues: '>= 0', optional: true, classification: 'npi', description: 'Business days between learning that the card was lost or stolen and telling us; absent when it was not' },
    { name: 'Disputes Last Year', type: 'integer', allowedValues: '>= 0', classification: 'npi' },
    { name: 'Account Age', type: 'days and time duration', classification: 'npi', description: 'Since the first deposit' },
  ],
  decisions: [
    { name: 'Days Elapsed', type: 'number', needs: ['Statement Date', 'Dispute Date'], logic: feel('(Dispute Date - Statement Date) / @"P1D"') },
    {
      name: 'Time Limit', question: 'How many days from the statement?', needs: ['Reason', 'Regulation E', 'Regulation Z', 'Network rules'],
      logic: table('U', ['Reason'], [{ name: 'Days', type: 'number' }], [['"unauthorized", "not received", "not as described"', '120', 'Network'], ['"duplicate"', '90', 'Network'], ['"cancelled"', '60', 'The law: never less']]),
    },
    { name: 'In Time', type: 'boolean', needs: ['Days Elapsed', 'Time Limit'], logic: feel('Days Elapsed <= Time Limit') },
    {
      name: 'Signals', question: 'How many signs that an investigator should look?', needs: ['Disputes Last Year', 'Account Age', 'Amount'],
      logic: table('C#', ['Disputes Last Year', 'Account Age', 'Amount'], [{ name: 'Signal', type: 'string' }], [
        ['>= 3', '-', '-', '"repeated"'],
        ['-', '< @"P180D"', '-', '"new client"'],
        ['-', '-', '> 2000', '"large"'],
      ]),
    },
    {
      name: 'Client Liability', needs: ['In Time', 'Reason', 'Card Type', 'Days To Report', 'Amount', 'Regulation E', 'Regulation Z'], type: 'number', question: 'The most the client can be liable for: the lowest cap wins',
      logic: table('C<', ['In Time', 'Reason', 'Card Type', 'Days To Report'], [{ name: 'Cap', type: 'number' }], [
        ['-', '-', '-', '-', 'Amount', 'Never more than the payment'],
        ['true', 'not("unauthorized")', '-', '-', '0', 'An error is not the client\'s'],
        ['-', '"unauthorized"', '"credit"', '-', '50', '12 CFR 1026.12(b)'],
        ['-', '"unauthorized"', '"debit"', '<= 2', '50', '12 CFR 1005.6(b)(1)'],
        ['-', '"unauthorized"', '"debit"', '> 2', '500', '12 CFR 1005.6(b)(2)'],
        ['true', '"unauthorized"', '"debit"', 'null', '0', 'Card not lost or stolen: 12 CFR 1005.6(b)(3)'],
      ]),
    },
    {
      name: 'Provisional Credit', needs: ['In Time', 'Card Type', 'Amount', 'Client Liability'], type: 'number', question: 'How much is credited while we investigate?',
      logic: table('U', ['In Time', 'Card Type'], [{ name: 'Credit', type: 'number' }], [
        ['true', '"debit"', 'Amount - Client Liability', '12 CFR 1005.11(c)(2)'],
        ['true', '"credit"', '0', 'Nothing is owed meanwhile: see Amount Not Collectable'],
        ['false', '-', '0'],
      ]),
    },
    {
      name: 'Amount Not Collectable', needs: ['In Time', 'Card Type', 'Amount'], type: 'number', question: 'What must not be collected nor reported meanwhile?',
      logic: table('U', ['In Time', 'Card Type'], [{ name: 'Amount', type: 'number' }], [['true', '"credit"', 'Amount', '12 CFR 1026.13(d)'], ['true', '"debit"', '0'], ['false', '-', '0']]),
    },
    {
      name: 'Deadlines', needs: ['Card Type', 'Account Age', 'Point Of Sale', 'Dispute procedure DP-7'], question: 'Within how many calendar days, never later than the business days the law counts?',
      logic: table('F', ['Card Type', 'Account Age', 'Point Of Sale'], [{ name: 'credit', type: 'number' }, { name: 'resolve', type: 'number' }], [
        ['"credit"', '-', '-', '30', '60', '12 CFR 1026.13(c): acknowledge in 30 days, two billing cycles to resolve'],
        ['-', '<= @"P30D"', '-', '20', '90', 'New account: 12 CFR 1005.11(c)(3)'],
        ['-', '-', 'true', '10', '90', 'Point of sale'],
        ['-', '-', '-', '10', '45'],
      ]),
    },
    { name: 'Credit Due', type: 'date', question: 'Credit (or, for credit cards, acknowledge) by', needs: ['Dispute Date', 'Deadlines', 'In Time'], logic: feel('if In Time then Dispute Date + duration("P" + string(Deadlines.credit) + "D") else null') },
    { name: 'Resolve By', type: 'date', needs: ['Dispute Date', 'Deadlines'], logic: feel('Dispute Date + duration("P" + string(Deadlines.resolve) + "D")') },
    {
      name: 'Evidence', needs: ['In Time', 'Reason', 'Card Type'], type: 'list<string>', question: 'What may we ask for? Never a condition to investigate or to credit',
      logic: table('R', ['In Time', 'Reason', 'Card Type'], [{ name: 'Item', type: 'string' }], [
        ['true', '-', '-', '"written_confirmation"'],
        ['true', '"not received", "not as described"', '"credit"', '"merchant_contact"', 'Claims and defenses: 12 CFR 1026.12(c)'],
        ['true', '"not as described"', '-', '"photos"'],
        ['true', '"cancelled"', '-', '"cancellation_notice"'],
      ]),
    },
    {
      name: 'Route', needs: ['In Time', 'Signals', 'Amount', 'Reason'], question: 'Which team, and by when?',
      logic: table('F', ['In Time', { expression: 'Signals', type: 'integer', allowedValues: '>= 0' }, 'Amount', 'Reason'], [
        { name: 'queue', type: 'string', allowedValues: '"reject", "investigations", "fraud", "disputes", "automatic"' }, { name: 'sla', type: 'days and time duration' },
      ], [
        ['false', '-', '-', 'not("unauthorized")', '"reject"', '@"PT0S"', 'Too late, and explained in writing'],
        ['-', '>= 2', '-', '-', '"investigations"', '@"P5D"'],
        ['-', '-', '-', '"unauthorized"', '"fraud"', '@"PT4H"'],
        ['-', '0', '<= 50', '-', '"automatic"', '@"PT0S"', 'Cheaper to refund than to dispute'],
        ['-', '-', '> 1000', '-', '"disputes"', '@"P1D"'],
        ['-', '-', '-', '-', '"disputes"', '@"P3D"'],
      ]),
    },
  ],
  tests: [
    { name: 'A small duplicate is refunded at once', inputs: { 'Statement Date': '2025-01-10', 'Dispute Date': '2025-02-01', Amount: 24.99, 'Card Type': 'debit', Reason: 'duplicate', 'Point Of Sale': true, 'Days To Report': null, 'Disputes Last Year': 0, 'Account Age': 'P1460D' }, expected: { 'Days Elapsed': 22, Route: { queue: 'automatic', sla: 'PT0S' }, 'Client Liability': 0, 'Provisional Credit': 24.99 } },
    { name: 'Day 61 is too late for a cancelled subscription', inputs: { 'Statement Date': '2025-01-01', 'Dispute Date': '2025-03-03', Amount: 120, 'Card Type': 'debit', Reason: 'cancelled', 'Point Of Sale': false, 'Days To Report': null, 'Disputes Last Year': 1, 'Account Age': 'P800D' }, expected: { 'In Time': false, 'Provisional Credit': 0, Route: { queue: 'reject', sla: 'PT0S' }, Evidence: [] } },
    { name: 'Suspicion never costs the client their credit', inputs: { 'Statement Date': '2025-01-10', 'Dispute Date': '2025-02-01', Amount: 2600, 'Card Type': 'debit', Reason: 'unauthorized', 'Point Of Sale': true, 'Days To Report': 1, 'Disputes Last Year': 5, 'Account Age': 'P100D' }, expected: { Signals: 3, Route: { queue: 'investigations', sla: 'P5D' }, 'Client Liability': 50, 'Provisional Credit': 2550, 'Credit Due': '2025-02-11' } },
  ],
});
