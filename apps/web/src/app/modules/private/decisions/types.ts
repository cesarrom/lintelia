import type { DecisionModel, DecisionTrace, ModelChange, Problem, TableAnalysis } from '@repo/dmn';

export interface DecisionRow {
  key: string; name: string; description: string | null; activeVersion: number | null; versions: number; publishedAt: string | null; publishedBy: string | null;
  updatedAt: string; updatedBy: string | null; decisions: number; inputs: number; tests: number; changed: boolean; evaluations: number;
  use: string | null; review: { submittedBy: string; createdAt: string } | null;
}
export interface VersionRow {
  version: number; status: 'active' | 'retired'; checksum: string; engineVersion: string; note: string | null; publishedAt: string; publishedBy: string; approvedBy: string | null; evaluations: number; openCases: number;
  report: { warnings?: string[]; tests?: number; tables?: Array<{ table: string; hitPolicy: string; rules: number; gaps: number; overlaps: number; exact: boolean }>; acceptedGaps?: Array<{ table: string; reason: string }> };
}
/** A submission for publication (a second person approves it). */
export interface Review {
  id: string; status: 'pending' | 'approved' | 'rejected' | 'withdrawn' | 'expired'; checksum: string; note: string | null; baseVersion: number | null; submittedBy: string; authors: string[]; createdAt: string; expiresAt: string;
  decidedBy: string | null; decidedAt: string | null; decisionReason: string | null; canApprove: boolean; obstacle: string | null; canWithdraw: boolean;
  report: { warnings?: string[]; tests?: number; use?: string | null; permittedUses?: string[]; acceptedGaps?: Array<{ table: string; reason: string }> };
}
export interface PendingReview { review: Review | null; model: DecisionModel; changes: ModelChange[]; impact: { sample: number; different: number; failing: number; byDecision: Record<string, number> } }
export interface DecisionDetail {
  review: Review | null;
  key: string; name: string; description: string | null; model: DecisionModel; updatedAt: string; updatedBy: string | null; versions: VersionRow[]; activeVersion: number | null; changed: boolean;
  check: { problems: Problem[]; tables: TableAnalysis[]; publishable: boolean };
  usage: Array<{ id: string; name: string; version: number; steps: Array<{ id: string; name: string; pin: 'case' | 'publish' | number }> }>;
}
/** A decision taken, as the API returns it. */
export interface EvaluationRow {
  id: string; caseId: string | null; step: string | null; model: { key: string; name: string; version: number }; checksum: string; decisions: string[]; inputs: Record<string, unknown>;
  results: Record<string, unknown> | null; trace: DecisionTrace[]; warnings: string[]; error: { code: string; message: string } | null; resultHash: string; source: string; evaluatedBy: string | null; createdAt: string;
}
/** A published model for the workflow editor (`GET /decisions/catalog`). */
export interface CatalogModel {
  key: string; name: string; description: string | null; version: number | null;
  inputs: Array<{ name: string; type: string; optional: boolean; description: string | null; allowedValues: string | null }>;
  decisions: Array<{ name: string; question: string | null; kind: string; rules: number | null; hitPolicy: string | null; top: boolean; inputs: string[]; outputs: Array<{ name: string | null; type: string; values: string[] | null }> }>;
}

/** What is selected in the diagram. */
export type Selection = { kind: 'decision' | 'input' | 'knowledge' | 'source' | 'note' | 'model'; id: string };

export const show = (value: unknown): string => {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.length ? value.map(show).join(', ') : 'none';
  if (typeof value === 'object') return Object.entries(value as Record<string, unknown>).map(([k, v]) => `${k}: ${show(v)}`).join(' · ');
  return String(value);
};
