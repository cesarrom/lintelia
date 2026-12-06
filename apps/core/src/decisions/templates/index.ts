import type { DecisionModel } from '@repo/dmn';
import { cardDispute } from './card-dispute';
import { customerRisk } from './customer-risk';
import { loanUnderwriting } from './loan-underwriting';

/** Ready-made decision models institutions start from and adapt. */
export const DECISION_TEMPLATES: Array<{ id: string; name: string; category: string; description: string; model: DecisionModel; workflow?: string }> = [
  { id: 'loan-underwriting', name: 'Personal loan underwriting', category: 'Lending', description: 'Score bands, pricing grid, affordability and delegated authorities.', model: loanUnderwriting },
  { id: 'customer-risk', name: 'Customer risk rating', category: 'Financial crime', description: 'CDD/AML score, legal overrides, due diligence, documents and next review.', model: customerRisk },
  { id: 'card-dispute', name: 'Card dispute triage', category: 'Cards', description: 'Time limits, liability, provisional credit, evidence and routing.', model: cardDispute },
];
