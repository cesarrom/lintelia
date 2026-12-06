import { ScrollView, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { filterItems, resolveItemValue, useResolved } from '../lib/expressions';
import { appCurrency, formatAs } from '../lib/format';
import { useLink } from '../runtime/runtime';
import { mix, useTheme } from '../theme';
import { Card, Divider, Empty, IconTile, Row, Text } from '../ui/kit';
import { useProps } from './content';
import { itemsOf, own, useItems, type WidgetProps } from './shared';

export function Stat(props: WidgetProps) {
  const p = useProps(props);
  return (
    <Card testID="stat" style={{ padding: 16, gap: 6 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}><Text variant="small" muted style={{ flex: 1 }}>{String(p.label ?? '')}</Text>{!!props.icon && <IconTile name={props.icon} size={30} />}</View>
      <Text variant="figure" style={{ fontSize: 23 }} numberOfLines={1} adjustsFontSizeToFit>{p.value === undefined ? '—' : formatAs(p.value, p.format ?? 'number', p.currency ?? appCurrency()) || '—'}</Text>
      {!!p.hint && <Text variant="small" muted>{String(p.hint)}</Text>}
    </Card>
  );
}

export function List(props: WidgetProps) {
  const { scope } = props;
  const items = useItems(props);
  const link = useLink();
  const rows = useResolved(async () => Promise.all((items ?? []).map(async (item) => ({
    item, title: String((await resolveItemValue(props.itemTitle ?? '{{item.name}}', item, scope)) ?? ''), subtitle: String((await resolveItemValue(props.itemSubtitle ?? '', item, scope)) ?? ''), value: props.itemValue ? await resolveItemValue(props.itemValue, item, scope) : undefined,
  }))), [items, props.itemTitle, props.itemSubtitle, props.itemValue, scope]);
  const clickable = link.has(own(props));
  return (
    <Card title={props.title} testID="list">
      {rows && !rows.length && <Empty>{props.empty || 'Nothing yet.'}</Empty>}
      {rows?.map((row, i) => (
        <View key={String(row.item.key ?? row.item.id ?? i)}>
          {i > 0 && <Divider />}
          <Row testID="list-item" icon={props.icon} title={row.title} subtitle={row.subtitle} chevron={clickable} onPress={clickable ? () => void link.go(own(props), row.item, scope) : undefined}
            value={row.value !== undefined ? formatAs(row.value, props.valueFormat ?? 'text', String(row.item.currency ?? props.currency ?? appCurrency())) : undefined} />
        </View>
      ))}
    </Card>
  );
}

export function Table(props: WidgetProps) {
  const t = useTheme();
  const items = useItems(props);
  const columns = (Array.isArray(props.columns) ? props.columns : []) as Array<{ field?: string; label?: string; format?: string }>;
  const right = (f?: string) => ['money', 'number', 'percent'].includes(f ?? '');
  return (
    <Card title={props.title} testID="table">
      {items && !items.length ? <Empty>{props.empty || 'Nothing yet.'}</Empty> : (
        <ScrollView horizontal contentContainerStyle={{ flexGrow: 1 }}>
          <View style={{ flexGrow: 1 }}>
            <View style={{ flexDirection: 'row', backgroundColor: t.subtle }}>{columns.map((c, i) => <Text key={i} variant="small" muted style={{ flexGrow: 1, minWidth: 110, padding: 10, textAlign: right(c.format) ? 'right' : 'left' }}>{c.label ?? c.field}</Text>)}</View>
            {items?.map((item, r) => <View key={String(item.key ?? r)} style={{ flexDirection: 'row', borderTopWidth: 1, borderColor: t.border }}>{columns.map((c, i) => <Text key={i} variant="label" style={{ flexGrow: 1, minWidth: 110, padding: 10, fontWeight: '400', textAlign: right(c.format) ? 'right' : 'left' }}>{formatAs(c.field ? item[c.field] : '', c.format ?? 'text', item.currency ?? appCurrency())}</Text>)}</View>)}
          </View>
        </ScrollView>
      )}
    </Card>
  );
}

/** `me`, or the item whose key is the page's parameter (the first one without it). */
export function Details({ title, source, fields, scope }: WidgetProps) {
  const list = (Array.isArray(fields) ? fields : []) as Array<{ path?: string; label?: string; format?: string }>;
  const items = source && source !== 'me' ? itemsOf(source, scope) : [];
  const item = !source || source === 'me' ? scope.me : scope.params?.key ? items.find((i) => String(i.key) === scope.params.key) : items[0];
  const values = useResolved(async () => Promise.all(list.map((f) => (f.path && item ? resolveItemValue(`= ${f.path}`, item, scope) : undefined))), [list, item, scope]);
  if (!item) return <Card title={title}><Empty>Not found.</Empty></Card>;
  const shown = list.map((f, i) => ({ ...f, value: values?.[i] })).filter((f) => f.value !== undefined && f.value !== null && f.value !== '');
  return (
    <Card title={title} testID="details">
      {shown.map((f, i) => <View key={i}>{i > 0 && <Divider />}<View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 16, paddingHorizontal: 16, paddingVertical: 12 }}><Text variant="label" muted style={{ fontWeight: '400' }}>{f.label ?? f.path}</Text><Text variant="label" style={{ flexShrink: 1, textAlign: 'right' }}>{formatAs(f.value, f.format ?? 'text', item.currency ?? appCurrency())}</Text></View></View>)}
    </Card>
  );
}

export function Chart(props: WidgetProps) {
  const t = useTheme();
  const { scope } = props;
  const items = useResolved(async () => filterItems(itemsOf(props.source, scope), props.filter, scope), [props.source, props.filter, scope]);
  const groups = new Map<string, number>();
  for (const item of items ?? []) { const key = String(item[props.groupBy ?? 'category'] ?? 'Other'); const n = Number(item[props.value ?? 'amount']) || 0; groups.set(key, (groups.get(key) ?? 0) + (props.absolute ? Math.abs(n) : n)); }
  const data = [...groups].map(([name, value]) => ({ name, value: Math.round(value * 100) / 100 })).sort((a, b) => b.value - a.value);
  const top = data.length > 6 ? [...data.slice(0, 5), { name: 'Other', value: data.slice(5).reduce((s, d) => s + d.value, 0) }] : data;
  const total = top.reduce((s, d) => s + d.value, 0);
  const fmt = (v: number) => formatAs(v, props.format ?? 'number', props.currency ?? appCurrency());
  const color = (i: number) => mix(t.primary, t.card, Math.min(0.8, i * 0.16));
  const radius = 62;
  const around = 2 * Math.PI * radius;
  let offset = 0;
  const highest = Math.max(1, ...top.map((d) => Math.abs(d.value)));
  return (
    <Card title={props.title} testID="chart">
      {items && !top.length ? <Empty>Nothing to show yet.</Empty> : props.kind === 'bar' ? (
        <View style={{ padding: 16, gap: 10 }}>{top.map((d, i) => <View key={d.name} style={{ gap: 4 }}><View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text variant="small">{d.name}</Text><Text variant="small" muted>{fmt(d.value)}</Text></View><View style={{ height: 10, borderRadius: 5, backgroundColor: t.subtle }}><View style={{ height: 10, borderRadius: 5, backgroundColor: color(i), width: `${(Math.abs(d.value) / highest) * 100}%` }} /></View></View>)}</View>
      ) : (
        <View style={{ padding: 16, gap: 16, alignItems: 'center' }}>
          <View style={{ width: 160, height: 160, alignItems: 'center', justifyContent: 'center' }}>
            <Svg width={160} height={160} style={{ position: 'absolute', transform: [{ rotate: '-90deg' }] }}>
              {top.map((d, i) => { const share = total > 0 ? Math.max(0, d.value) / total : 0; const dash = share * around; const node = <Circle key={d.name} cx={80} cy={80} r={radius} stroke={color(i)} strokeWidth={24} fill="none" strokeDasharray={`${Math.max(0, dash - 2)} ${around}`} strokeDashoffset={-offset} />; offset += dash; return node; })}
            </Svg>
            <Text variant="small" muted>Total</Text><Text variant="heading" testID="chart-total">{fmt(total)}</Text>
          </View>
          <View style={{ alignSelf: 'stretch', gap: 8 }}>{top.map((d, i) => <View key={d.name} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}><View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: color(i) }} /><Text variant="label" style={{ flex: 1, fontWeight: '400' }} numberOfLines={1}>{d.name}</Text><Text variant="small" muted>{total ? Math.round((d.value / total) * 100) : 0}%</Text><Text variant="label" style={{ minWidth: 84, textAlign: 'right' }}>{fmt(d.value)}</Text></View>)}</View>
        </View>
      )}
    </Card>
  );
}

export function ProgressList(props: WidgetProps) {
  const t = useTheme();
  const { scope } = props;
  const rows = useResolved(async () => Promise.all(itemsOf(props.source, scope).map(async (item) => ({
    key: String(item.key), label: String((await resolveItemValue(props.label ?? '{{item.name}}', item, scope)) ?? ''), current: Number(await resolveItemValue(props.current ?? '= current', item, scope)) || 0, target: Number(await resolveItemValue(props.target ?? '= target', item, scope)) || 0,
  }))), [own(props), scope]);
  const fmt = (v: number) => formatAs(v, props.format ?? 'number', props.currency ?? appCurrency());
  return (
    <Card title={props.title} testID="progress-list">
      {rows && !rows.length && <Empty>Nothing yet.</Empty>}
      <View style={{ padding: 16, gap: 16 }}>
        {rows?.map((r) => { const ratio = r.target > 0 ? r.current / r.target : 0; return <View key={r.key} style={{ gap: 6 }}><View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text variant="label">{r.label}</Text><Text variant="label" muted><Text variant="label" color={ratio > 1 ? t.danger : t.text}>{fmt(r.current)}</Text> of {fmt(r.target)}</Text></View><View style={{ height: 8, borderRadius: 4, backgroundColor: t.subtle, overflow: 'hidden' }}><View style={{ height: 8, width: `${Math.min(100, ratio * 100)}%`, backgroundColor: ratio > 1 ? t.danger : ratio > 0.85 ? t.warning : t.primary }} /></View></View>; })}
      </View>
    </Card>
  );
}
