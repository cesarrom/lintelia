import { formatAs } from '../lib/format';
import { parsePaymentCode, VALUE_CHECKS } from '../lib/payment-codes';
import type { ScreenField } from '../runtime/types';

/** The checks of a journey's answers, as the API makes them again. */
export type Values = Record<string, unknown>;

export const isEmpty = (field: ScreenField, value: unknown) => value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length) || (field.type === 'checkbox' && value !== true);

/** What expressions read: the answers, plus what each scanned code says (`<key>Details`). */
export function screenScope(fields: ScreenField[], values: Values): Values {
  const scope: Values = { ...values };
  for (const field of fields) {
    const value = values[field.key];
    if (field.type === 'scan' && field.parse && field.parse !== 'raw' && typeof value === 'string' && value) { const { raw: _raw, ...details } = parsePaymentCode(value, field.parse); scope[`${field.key}Details`] = details; }
  }
  return scope;
}

export function problemOf(field: ScreenField, value: unknown): string | null {
  if (field.type === 'display') return null;
  if (isEmpty(field, value)) {
    if (!field.required) return null;
    return field.type === 'checkbox' ? 'Please confirm to continue' : field.type === 'file' ? 'Please add a file (wait until it is checked)' : field.type === 'signature' ? 'Please sign and save your signature' : field.type === 'scan' ? 'Please scan the code' : 'Required';
  }
  if (field.type === 'number' || field.type === 'money' || field.type === 'slider') {
    const n = Number(value);
    if (!Number.isFinite(n)) return 'Enter a number';
    if (field.min !== undefined && n < field.min) return `At least ${field.type === 'money' ? formatAs(field.min, 'money') : field.min}`;
    if (field.max !== undefined && n > field.max) return `At most ${field.type === 'money' ? formatAs(field.max, 'money') : field.max}`;
  }
  if (field.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return 'Enter a date';
  if (field.type === 'otp' && !new RegExp(`^\\d{${field.length ?? 6}}$`).test(String(value))) return `Enter the ${field.length ?? 6} digits`;
  if (field.type === 'scan' && field.parse && field.parse !== 'raw' && field.parse !== 'auto') { const d = parsePaymentCode(String(value), field.parse); if (!d.valid) return d.problem ?? 'This code cannot be read'; }
  if (typeof value === 'string' && value) {
    if (field.pattern) { try { if (!new RegExp(field.pattern).test(value)) return field.patternMessage ?? 'Not in the expected format'; } catch { /* refused at publication */ } }
    if (field.check && VALUE_CHECKS[field.check] && !VALUE_CHECKS[field.check].test(value)) { const m = VALUE_CHECKS[field.check].message; return m.charAt(0).toUpperCase() + m.slice(1); }
  }
  return null;
}
