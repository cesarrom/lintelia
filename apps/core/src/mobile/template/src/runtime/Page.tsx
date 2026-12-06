import { type ReactNode } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { messageOf } from '../api/client';
import { resolveValue, useResolved, useVisible, type Scope } from '../lib/expressions';
import { useTheme } from '../theme';
import { Loading, Notice, Text } from '../ui/kit';
import { WIDGETS } from '../widgets';
import { scopeOf, useAppData, useRuntime } from './runtime';
import type { Widget } from './types';

/** A page: its data, its title and its widgets. Pull to refresh. */
export function Page({ title, description, hideTitle, sources, params = {}, floating, children }: {
  title: string; description?: string; hideTitle?: boolean; sources: string[]; params?: Record<string, string>; /** What floats over the page. */ floating?: (scope: Scope) => ReactNode; children: (scope: Scope) => ReactNode;
}) {
  const t = useTheme();
  const { data, error, isLoading, refetch, isRefetching } = useAppData(sources);
  const scope = scopeOf(data, params);
  const heading = useResolved(async () => ({ title: String((await resolveValue(title, scope)) ?? ''), description: description ? String((await resolveValue(description, scope)) ?? '') : '' }), [title, description, scope]);
  return (
    <View style={{ flex: 1, backgroundColor: t.canvas }}>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 96, gap: 16, width: '100%', maxWidth: 720, alignSelf: 'center' }} refreshControl={<RefreshControl refreshing={isRefetching && !isLoading} onRefresh={() => void refetch()} tintColor={t.primary} />}>
        {!hideTitle && !!heading && <View style={{ gap: 4, paddingTop: 4 }}><Text variant="title" accessibilityRole="header" testID="page-title">{heading.title}</Text>{!!heading.description && <Text muted>{heading.description}</Text>}</View>}
        {isLoading ? <Loading /> : error && !data ? <Notice tone="danger">{messageOf(error)}</Notice> : children(scope)}
      </ScrollView>
      {data && floating?.(scope)}
    </View>
  );
}

/** Shows its content while a rule holds. */
export function When({ rule, scope, children }: { rule: string; scope: Scope; children: ReactNode }) {
  return useVisible(rule, scope) ? <>{children}</> : null;
}

/** Widgets drawn from a definition (pages published after this build). */
export function WidgetList({ widgets, scope }: { widgets: Widget[]; scope: Scope }) {
  return <>{widgets.map((w) => <DynamicWidget key={w.id} widget={w} scope={scope} />)}</>;
}
function DynamicWidget({ widget, scope }: { widget: Widget; scope: Scope }) {
  const visible = useVisible(widget.visibleIf, scope);
  const Component = WIDGETS[widget.type];
  if (!visible || !Component) return null;
  return <Component {...widget.props} scope={scope}>{widget.children?.length ? <WidgetList widgets={widget.children} scope={scope} /> : null}</Component>;
}

/** Sources a page reads (as the API allows them). */
export function sourcesOf(page: { title?: string; description?: string; widgets: Widget[] }): string[] {
  const found = new Set<string>(['me']);
  const SOURCES: Record<string, string[]> = { 'quick-actions': ['journeys'], journeys: ['journeys'], applications: ['cases'], requests: ['requests'], notifications: ['notifications'] };
  const scan = (value: unknown): void => {
    if (typeof value === 'string') { for (const m of value.matchAll(/records\.([a-z][a-z0-9_-]*)/g)) found.add(`records:${m[1]}`); return; }
    if (Array.isArray(value)) value.forEach(scan); else if (value && typeof value === 'object') Object.values(value).forEach(scan);
  };
  const visit = (w: Widget) => {
    if (typeof w.props?.source === 'string' && w.props.source) found.add(w.props.source);
    for (const s of SOURCES[w.type] ?? []) found.add(s);
    scan(w.props); scan(w.visibleIf);
    w.children?.forEach(visit);
  };
  scan(page.title); scan(page.description);
  page.widgets.forEach(visit);
  return [...found];
}

/** A page published after this build, or one the build does not have. */
export function DynamicPage({ name, params }: { name: string; params?: Record<string, string> }) {
  const { definition } = useRuntime();
  const page = definition.pages[name];
  if (!page) return <View style={{ padding: 24 }}><Notice>This page is not available any more.</Notice></View>;
  const floating = page.widgets.filter((w) => w.type === 'fab');
  return (
    <Page title={page.title} description={page.description} hideTitle={page.hideTitle} sources={sourcesOf(page)} params={params} floating={(scope) => <WidgetList widgets={floating} scope={scope} />}>
      {(scope) => <WidgetList widgets={page.widgets.filter((w) => w.type !== 'fab')} scope={scope} />}
    </Page>
  );
}
