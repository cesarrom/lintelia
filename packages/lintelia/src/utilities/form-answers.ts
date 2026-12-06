/**
 * The rules of a form's answers (the institution's forms: FormConfig), without anything else: the API checks what it is
 * sent with them, the portal and the mobile app show the same messages before sending. This file is copied into the
 * mobile app as it is (apps/core/src/mobile/project.ts).
 */
export interface FormField {
  id: string;
  type: string;
  name: string;
  label: string;
  required: boolean;
  config: Record<string, unknown>;
}
interface ConfigLike { components?: Array<{ id: string; type: string; config?: Record<string, unknown> }> }

/** Fields of a form, in order (separators and texts are not fields). */
export function formFields(form: ConfigLike): FormField[] {
  return (form.components ?? []).flatMap((c) => {
    const config = c.config ?? {};
    const name = config.propertyName;
    if (typeof name !== 'string' || !name || ['separator', 'pageSeparator', 'richText'].includes(c.type)) return [];
    return [{ id: c.id, type: c.type, name, label: String(config.label || config.text || name), required: config.required === true, config }];
  });
}

/** Pages of a form: its components between page separators. */
export function formPages<C extends { type: string; config?: Record<string, unknown> }>(form: { components?: C[] }): Array<{ title: string | null; description: string | null; components: C[] }> {
  const pages: Array<{ title: string | null; description: string | null; components: C[] }> = [{ title: null, description: null, components: [] }];
  for (const c of form.components ?? []) {
    if (c.type === 'pageSeparator') pages.push({ title: String(c.config?.title ?? '') || null, description: String(c.config?.description ?? '') || null, components: [] });
    else pages[pages.length - 1].components.push(c);
  }
  return pages.filter((p, i) => p.components.length || (pages.length === 1 && i === 0));
}

export interface FormOption { value: string; label: string }
/** The options of a field; `null` when they come from a variable the form does not hold. */
export function formOptions(field: Pick<FormField, 'type' | 'config'>): FormOption[] | null {
  const list = (value: unknown): FormOption[] => (Array.isArray(value) ? value.filter((o): o is FormOption => !!o && typeof o === 'object' && typeof (o as FormOption).value === 'string') : []);
  if (field.type === 'radio') return list(field.config.options);
  const source = field.config.source as { type?: string; options?: unknown } | undefined;
  return source?.type === 'variable' ? null : list(source?.options);
}

export const emptyAnswer = (value: unknown) => value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0);

const number = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value)) ? Number(value) : null);

/** Why an answer will not do (`null`: it will). */
export function answerProblem(field: FormField, value: unknown): string | null {
  const { config } = field;
  if (field.type === 'checkbox') {
    if (value !== undefined && value !== null && typeof value !== 'boolean') return 'Answer yes or no';
    return field.required && value !== true ? 'Please confirm to continue' : null;
  }
  if (emptyAnswer(value)) return field.required ? (field.type === 'file' || field.type === 'image' ? 'Please add a file' : 'Required') : null;
  const rules = (config.validation ?? {}) as Record<string, unknown>;
  switch (field.type) {
    case 'number': case 'range': case 'rating': {
      const n = number(value);
      if (n === null) return 'Enter a number';
      const min = field.type === 'rating' ? 1 : number(field.type === 'range' ? config.min : rules.min);
      const max = field.type === 'rating' ? number(config.maxRating) ?? 5 : number(field.type === 'range' ? config.max : rules.max);
      if (min !== null && n < min) return `At least ${min}`;
      if (max !== null && n > max) return `At most ${max}`;
      const precision = number(rules.precision);
      if (precision !== null && Math.abs(n * 10 ** precision - Math.round(n * 10 ** precision)) > 1e-6) return precision === 0 ? 'A whole number' : `At most ${precision} decimals`;
      return null;
    }
    case 'multiselect': {
      if (!Array.isArray(value) || !value.every((v) => typeof v === 'string')) return 'Choose from the list';
      const options = formOptions(field);
      if (options?.length && config.creatable !== true && !value.every((v) => options.some((o) => o.value === v))) return 'Choose from the list';
      const [least, most] = [number(config.minSelect), number(config.maxSelect)];
      if (least !== null && value.length < least) return `Choose at least ${least}`;
      if (most !== null && value.length > most) return `Choose at most ${most}`;
      return null;
    }
    case 'file': case 'image': {
      if (!Array.isArray(value)) return 'Please add a file';
      const most = number((rules as { maxFiles?: unknown }).maxFiles);
      return most !== null && value.length > most ? `At most ${most} files` : null;
    }
    default:
  }
  if (typeof value !== 'string') return 'Enter a text';
  const text = value.trim();
  switch (field.type) {
    case 'select': case 'radio': { const options = formOptions(field); return options?.length && !options.some((o) => o.value === text) ? 'Choose from the list' : null; }
    case 'email': if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) return 'Enter an e-mail address'; break;
    case 'phone': if ((text.match(/\d/g) ?? []).length < 7) return 'Enter a phone number'; break;
    case 'url': if (!/^([a-z]+:\/\/)?[^\s/]+\.[^\s]+$/i.test(text)) return 'Enter a web address'; break;
    case 'color': if (!/^(#[0-9a-f]{6}|rgb\(.+\))$/i.test(text)) return 'Choose a color'; break;
    case 'time': if (!/^([01]\d|2[0-3]):[0-5]\d/.test(text)) return 'Enter a time'; break;
    case 'date': {
      if (!/^\d{4}-\d{2}-\d{2}/.test(text) || Number.isNaN(Date.parse(text))) return 'Enter a date';
      const day = text.slice(0, 10);
      if (typeof rules.minDate === 'string' && day < rules.minDate) return `Not before ${rules.minDate}`;
      if (typeof rules.maxDate === 'string' && day > rules.maxDate) return `Not after ${rules.maxDate}`;
      break;
    }
    case 'datetime': if (Number.isNaN(Date.parse(text)) && !/^([01]\d|2[0-3]):[0-5]\d/.test(text)) return 'Enter a date and time'; break;
    default:
  }
  if (['text', 'textarea', 'password', 'email'].includes(field.type)) {
    const [least, most] = [number(rules.minLength), number(rules.maxLength)];
    if (least !== null && value.length < least) return `At least ${least} characters`;
    if (most !== null && value.length > most) return `At most ${most} characters`;
    if (typeof rules.pattern === 'string' && rules.pattern) { try { if (!new RegExp(rules.pattern).test(value)) return 'Not in the expected format'; } catch { /* a pattern nobody can check */ } }
  }
  return null;
}

/** What is wrong with a form's answers, by field; nothing else than its fields is kept. */
export function checkAnswers(form: ConfigLike, answers: Record<string, unknown>): { answers: Record<string, unknown>; errors: Record<string, string> } {
  const kept: Record<string, unknown> = {};
  const errors: Record<string, string> = {};
  for (const field of formFields(form)) {
    const value = Object.prototype.hasOwnProperty.call(answers, field.name) ? answers[field.name] : undefined;
    const problem = answerProblem(field, value);
    if (problem) errors[field.name] = problem;
    else if (value !== undefined) kept[field.name] = ['number', 'range', 'rating'].includes(field.type) && typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  }
  return { answers: kept, errors };
}
