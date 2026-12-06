import type { ReactNode } from 'react';
import { filterItems, useResolved, type Scope } from '../lib/expressions';

/** Props as the designer set them (expressions unresolved), plus the page's scope. */
export type WidgetProps = { scope: Scope; children?: ReactNode } & Record<string, any>;

export function itemsOf(source: unknown, scope: Scope): Array<Record<string, any>> {
  if (typeof source !== 'string' || !source) return [];
  if (source.startsWith('records:')) return scope.records?.[source.slice(8)] ?? [];
  if (source === 'me') return scope.me ? [scope.me] : [];
  return Array.isArray(scope[source]) ? scope[source] : [];
}
export function sortItems<T extends Record<string, any>>(items: T[], field: unknown, descending: unknown): T[] {
  if (typeof field !== 'string' || !field) return items;
  const sorted = [...items].sort((a, b) => (typeof a[field] === 'number' && typeof b[field] === 'number' ? a[field] - b[field] : String(a[field] ?? '').localeCompare(String(b[field] ?? ''), 'en', { numeric: true })));
  return descending ? sorted.reverse() : sorted;
}
/** Items of a widget's source: filtered, sorted, limited. */
export function useItems(props: WidgetProps, source = props.source) {
  const { scope } = props;
  return useResolved(async () => {
    const sorted = sortItems(await filterItems(itemsOf(source, scope), props.filter, scope), props.sort, props.descending);
    const limit = Number(props.limit);
    return limit > 0 ? sorted.slice(0, limit) : sorted;
  }, [source, props.filter, props.sort, props.descending, props.limit, scope]);
}
/** The props without what is not the designer's. */
export const own = ({ scope: _scope, children: _children, ...props }: WidgetProps): Record<string, any> => props;
