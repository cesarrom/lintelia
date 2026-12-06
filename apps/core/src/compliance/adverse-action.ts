/**
 * Adverse action on credit (docs/compliance/us-florida.md): the notice the Equal Credit Opportunity Act (Regulation B,
 * 12 CFR 1002.9, sample forms C-1 to C-4) and the Fair Credit Reporting Act (15 U.S.C. 1681m) ask for.
 */

/** Principal reasons by code, in the words of the sample forms of Regulation B (appendix C). */
export const ADVERSE_REASONS: Record<string, string> = {
  application_incomplete: 'Credit application incomplete',
  insufficient_credit_references: 'Insufficient number of credit references provided',
  unable_to_verify_references: 'Unable to verify credit references',
  temporary_employment: 'Temporary or irregular employment',
  unable_to_verify_employment: 'Unable to verify employment',
  length_of_employment: 'Length of employment',
  income_insufficient: 'Income insufficient for amount of credit requested',
  obligations_excessive: 'Excessive obligations in relation to income',
  unable_to_verify_income: 'Unable to verify income',
  length_of_residence: 'Length of residence',
  unable_to_verify_residence: 'Unable to verify residence',
  no_credit_file: 'No credit file',
  limited_credit_experience: 'Limited credit experience',
  poor_performance_with_us: 'Poor credit performance with us',
  delinquent_obligations: 'Delinquent past or present credit obligations with others',
  collection_or_judgment: 'Collection action or judgment',
  garnishment_or_foreclosure: 'Garnishment or attachment, foreclosure or repossession',
  bankruptcy: 'Bankruptcy',
  too_many_inquiries: 'Number of recent inquiries on credit bureau report',
  insufficient_number_of_credit_references: 'Insufficient number of credit references on the credit report',
  collateral_insufficient: 'Value or type of collateral not sufficient',
  not_of_legal_age: 'Not of legal age to enter into a binding contract',
};

/** The federal agency that administers compliance, by the kind of creditor (appendix A of Regulation B). */
export const REGULATORS: Record<string, string> = {
  occ: 'Office of the Comptroller of the Currency, Customer Assistance Group, P.O. Box 53570, Houston, TX 77052',
  cfpb: 'Bureau of Consumer Financial Protection, 1700 G Street NW, Washington, DC 20552',
  fdic: 'Division of Depositor and Consumer Protection, National Center for Consumer and Depositor Assistance, Federal Deposit Insurance Corporation, 1100 Walnut Street, Box #11, Kansas City, MO 64106',
  frb: 'Federal Reserve Consumer Help Center, P.O. Box 1200, Minneapolis, MN 55480',
  ncua: 'National Credit Union Administration, Office of Consumer Financial Protection, 1775 Duke Street, Alexandria, VA 22314',
  ftc: 'Federal Trade Commission, Equal Credit Opportunity, Washington, DC 20580',
};

/** Reasons that say nothing (12 CFR 1002.9(b)(2) and its commentary). */
const EMPTY_REASONS = /^(?:internal (?:standards|policy|policies)|(?:credit )?score(?: too low| below .*)?|did not (?:meet|qualify).*|failed to (?:achieve|meet).*score.*|policy|credit_history|other)$/i;

export const reasonText = (reason: string) => ADVERSE_REASONS[reason] ?? reason;

export interface ConsumerReport { agency: string; address?: string; phone?: string; score?: number | null; scoreDate?: string | null; range?: string | null; factors?: string[] }
export interface AdverseActionInput {
  creditor: { name: string; address?: string };
  applicant: string;
  reference: string;
  /** What was asked for, e.g. `a personal loan of $12,000.00`. */
  request?: string;
  reasons: string[];
  report?: ConsumerReport | null;
  regulator: string;
  issuedAt: Date;
}

/** Why these reasons will not do (null: they will). */
export function reasonsProblem(reasons: string[]): string | null {
  if (!reasons.length) return 'adverse action needs its principal reasons';
  const empty = reasons.find((r) => EMPTY_REASONS.test(r.trim()));
  return empty ? `"${empty}" is not a reason the applicant could act on (12 CFR 1002.9(b)(2))` : null;
}

const date = (d: Date) => new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'America/New_York' }).format(d);

/** The notice, as plain text. */
export function adverseActionNotice(input: AdverseActionInput): { title: string; body: string } {
  const reasons = input.reasons.slice(0, 4).map(reasonText);
  const lines = [
    'NOTICE OF ACTION TAKEN AND STATEMENT OF REASONS', '',
    `Creditor: ${input.creditor.name}${input.creditor.address ? `, ${input.creditor.address}` : ''}`,
    `Date: ${date(input.issuedAt)}`, `Applicant: ${input.applicant}`, `Application: ${input.reference}${input.request ? `, ${input.request}` : ''}`, '',
    'Thank you for applying. We have considered your application and are unable to approve it.', '',
    'Principal reason(s) for our decision:', ...reasons.map((r) => `  • ${r}`), '',
  ];
  if (input.report) {
    const r = input.report;
    lines.push(
      'Disclosure of use of information obtained from an outside source',
      `Our decision was based in whole or in part on information in a consumer report from: ${[r.agency, r.address, r.phone].filter(Boolean).join(', ')}. The reporting agency played no part in our decision and is unable to supply specific reasons why we have denied credit to you. You have a right to know the information in your credit file. You have a right to a free copy of your report from the reporting agency, if you request it no later than 60 days after you receive this notice. If you find that any information in the report is inaccurate or incomplete, you have the right to dispute the matter with the reporting agency.`, '',
    );
    if (r.score !== null && r.score !== undefined) {
      lines.push(
        `We also obtained your credit score from this agency and used it in making our decision. Your credit score is a number that reflects the information in your credit report. It can change, depending on how the information changes.`,
        `Your credit score: ${r.score}`, ...(r.scoreDate ? [`Date: ${r.scoreDate}`] : []), ...(r.range ? [`Scores range from ${r.range}`] : []),
        ...(r.factors?.length ? ['Key factors that adversely affected your credit score:', ...r.factors.slice(0, 5).map((f) => `  • ${reasonText(f)}`)] : []), '',
      );
    }
  }
  lines.push(
    'Notice: The Federal Equal Credit Opportunity Act prohibits creditors from discriminating against credit applicants on the basis of race, color, religion, national origin, sex, marital status, age (provided the applicant has the capacity to enter into a binding contract); because all or part of the applicant\'s income derives from any public assistance program; or because the applicant has in good faith exercised any right under the Consumer Credit Protection Act. '
    + `The Federal agency that administers compliance with this law concerning this creditor is ${REGULATORS[input.regulator] ?? input.regulator}.`,
  );
  return { title: 'Notice of action taken on your application', body: lines.join('\n') };
}
