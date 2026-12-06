import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Ready-made workflows institutions start from and adapt (like Camunda/Pega accelerators). */
export const WORKFLOW_TEMPLATES = [
  { id: 'loan-pre-approval', name: 'Personal loan pre-approval', category: 'Lending', description: 'Affordability estimate, automatic pre-approval of small loans, credit review with four-eyes above 50,000.' },
  { id: 'suspicious-activity', name: 'Suspicious activity investigation', category: 'Financial crime', description: 'Flagged client: analyst triage, senior investigation (with requests to the client), MLRO decision on a SAR.' },
  { id: 'account-opening', name: 'Account opening review', category: 'Onboarding', description: 'Manual review of every application with requests for documents.' },
  { id: 'loan-decision', name: 'Personal loan (decision tables)', category: 'Lending', description: 'Underwriting, price, authority and adverse action notices by a decision model; the rules of the day the case started apply to the end.', decisionModel: 'loan-underwriting' },
  { id: 'customer-risk-rating', name: 'Customer risk rating (decision tables)', category: 'Financial crime', description: 'CDD/AML rating by a decision model, due diligence by level, rated again when the file is complete.', decisionModel: 'customer-risk' },
  { id: 'card-dispute', name: 'Card dispute (decision tables)', category: 'Cards', description: 'Disputed card payments under Regulations E and Z: time limits, client liability, provisional credit, deadlines, routing.', decisionModel: 'card-dispute' },
] as const;

export function templateYaml(id: string): string | null {
  if (!WORKFLOW_TEMPLATES.some((t) => t.id === id)) return null;
  return readFileSync(join(import.meta.dir, `${id}.yaml`), 'utf8');
}
