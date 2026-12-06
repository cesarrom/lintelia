import { decisionModelSchema, type DecisionModel } from '@repo/dmn';
import { UnprocessableError } from '../http/errors';

/** A model as sent by the editor, or the reasons it is not one. */
export function parseModel(raw: unknown): DecisionModel {
  const parsed = decisionModelSchema.safeParse(raw);
  if (!parsed.success) throw new UnprocessableError('This is not a decision model', parsed.error.issues.slice(0, 20).map((i) => `${i.path.join('.') || 'model'}: ${i.message}`));
  return parsed.data;
}
