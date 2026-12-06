import { FeelDate, FeelDateTime, FeelTime, parseDuration, DaysDuration, MonthsDuration, type FeelValue } from '../feel/values';

export * from '../feel/values';

/** ISO text as a value of a temporal type. */
export function temporalOf(text: string, base: string): FeelValue {
  switch (base) {
    case 'date': return FeelDate.parse(text);
    case 'time': return FeelTime.parse(text);
    case 'date and time': return text.includes('T') ? FeelDateTime.parse(text) : null;
    case 'days and time duration': { const d = parseDuration(text); return d instanceof DaysDuration ? d : null; }
    case 'years and months duration': { const d = parseDuration(text); return d instanceof MonthsDuration ? d : null; }
    case 'duration': return parseDuration(text);
    default: return null;
  }
}
