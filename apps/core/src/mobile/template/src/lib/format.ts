import { definition } from '../generated/definition';

const CURRENCY_LOCALE: Record<string, string> = { USD: 'en-US', CAD: 'en-CA', AUD: 'en-AU', NZD: 'en-NZ', EUR: 'en-IE', MXN: 'es-MX', BRL: 'pt-BR', ARS: 'es-AR', INR: 'en-IN' };
export const appCurrency = (): string => definition.currency ?? 'USD';
const appLocale = (): string => definition.locale ?? 'en-US';
const localeFor = (code: string) => (definition.locale && code === appCurrency() ? definition.locale : CURRENCY_LOCALE[code] ?? appLocale());

const cache = new Map<string, Intl.NumberFormat>();
function moneyFormat(currency: string) {
  const code = /^[A-Z]{3}$/.test(currency) ? currency : appCurrency();
  if (!cache.has(code)) cache.set(code, new Intl.NumberFormat(localeFor(code), { style: 'currency', currency: code }));
  return cache.get(code)!;
}
export const currencySymbol = (currency = appCurrency()) => moneyFormat(currency).format(0).replace(/[\d\s.,\u00a0\u202f]/g, '') || currency;

export function formatRelative(value: string): string {
  const then = new Date(value).getTime();
  if (Number.isNaN(then)) return value;
  const minutes = Math.round((Date.now() - then) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.round(minutes / 60)} h ago`;
  if (minutes < 7 * 24 * 60) return `${Math.round(minutes / 1440)} d ago`;
  return new Date(value).toLocaleDateString(appLocale(), { day: 'numeric', month: 'short', year: 'numeric' });
}

/** A value for display: amounts in the record's currency, else the app's. */
export function formatAs(value: unknown, format?: string, currency?: string): string {
  if (value === undefined || value === null || value === '') return '';
  const n = Number(value);
  switch (format) {
    case 'money': return Number.isFinite(n) ? moneyFormat(currency || appCurrency()).format(n) : String(value);
    case 'number': return Number.isFinite(n) ? n.toLocaleString(appLocale(), { maximumFractionDigits: 2 }) : String(value);
    case 'percent': return Number.isFinite(n) ? `${n.toLocaleString(appLocale(), { maximumFractionDigits: 2 })}%` : String(value);
    case 'date': case 'datetime': {
      const date = new Date(String(value));
      if (Number.isNaN(date.getTime())) return String(value);
      return format === 'date' ? date.toLocaleDateString(appLocale(), { day: 'numeric', month: 'short', year: 'numeric' })
        : date.toLocaleString(appLocale(), { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    }
    case 'relative': return formatRelative(String(value));
    default: return typeof value === 'object' ? JSON.stringify(value) : String(value);
  }
}

export function dayLabel(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Earlier';
  const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((start(new Date()) - start(date)) / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return date.toLocaleDateString(appLocale(), { weekday: 'long', day: 'numeric', month: 'long' });
}
