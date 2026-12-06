import { Pressable, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import qrcode from 'qrcode-generator';
import { useMemo, useState } from 'react';
import Svg, { Path, Rect } from 'react-native-svg';
import { appCurrency, formatAs, formatRelative } from '../lib/format';
import { buildEmvPayload, buildEpcPayload } from '../lib/payment-codes';
import { useLink, useRuntime } from '../runtime/runtime';
import type { JourneyItem, MyCase, MyRequest, NotificationItem } from '../runtime/types';
import { useTheme } from '../theme';
import { Icon } from '../ui/Icon';
import { Badge, Button as KitButton, Card, Divider, Empty, IconTile, Row, Text, type ButtonVariant } from '../ui/kit';
import { useProps } from './content';
import { own, type WidgetProps } from './shared';

export function QuickActions({ title, actions, scope }: WidgetProps) {
  const link = useLink();
  const runtime = useRuntime();
  const list = (Array.isArray(actions) ? actions : []) as Array<{ label?: string; icon?: string; journey?: string; page?: string }>;
  const journeys = (scope.journeys ?? []) as JourneyItem[];
  // A journey the client may not start is not offered; hidden ones are never listed, so they stay.
  const shown = list.filter((a) => !a.journey || !Array.isArray(scope.journeys) || runtime.definition.journeys[a.journey]?.hidden || journeys.some((j) => j.key === a.journey));
  return (
    <Card bare title={title} testID="quick-actions">
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {shown.map((a, i) => (
          <Pressable key={i} testID="quick-action" accessibilityRole="button" disabled={!!link.starting} onPress={() => void link.go(a, null, scope)} style={({ pressed }) => ({ width: '25%', alignItems: 'center', gap: 6, paddingVertical: 8, opacity: pressed || link.starting === a.journey ? 0.6 : 1 })}>
            <IconTile name={a.icon || 'arrow-right'} size={50} /><Text variant="small" style={{ textAlign: 'center', fontWeight: '500' }} numberOfLines={2}>{a.label}</Text>
          </Pressable>
        ))}
      </View>
    </Card>
  );
}

export function Journeys({ title, category, scope }: WidgetProps) {
  const runtime = useRuntime();
  const journeys = ((scope.journeys ?? []) as JourneyItem[]).filter((j) => !category || j.category === category);
  return (
    <Card title={title} testID="journeys">
      {!journeys.length && <Empty>Nothing to start right now.</Empty>}
      {journeys.map((j, i) => <View key={j.key}>{i > 0 && <Divider />}<Row testID="journey-item" icon={j.icon || 'sparkles'} title={j.title} subtitle={j.description ?? undefined} chevron onPress={() => void runtime.startJourney(j.key)} /></View>)}
    </Card>
  );
}

export function Applications({ title, limit, empty, scope }: WidgetProps) {
  const t = useTheme();
  const runtime = useRuntime();
  const cases = ((scope.cases ?? []) as MyCase[]).slice(0, Number(limit) > 0 ? Number(limit) : undefined);
  return (
    <Card title={title} testID="applications">
      {!cases.length && <Empty>{empty || 'No applications yet.'}</Empty>}
      {cases.map((c, i) => (
        <View key={c.id}>{i > 0 && <Divider />}
          <Row testID="application" icon={c.icon || 'file-text'} title={c.title} subtitle={`${c.reference}${c.stage && !c.final ? ` · ${c.stage}` : ''} · ${formatRelative(c.updatedAt)}`} onPress={() => runtime.openCase(c.id, c.journey)}
            value={<Badge label={c.waitingForMe ? 'Waiting for you' : c.statusLabel} tone={c.waitingForMe ? 'warning' : ['approved', 'completed'].includes(c.status) ? 'success' : c.final ? 'muted' : 'primary'} />}>
            {!c.final && <View style={{ height: 5, borderRadius: 3, backgroundColor: t.subtle, marginTop: 6, maxWidth: 180 }}><View style={{ height: 5, borderRadius: 3, width: `${c.progress}%`, backgroundColor: c.waitingForMe ? t.warning : t.primary }} /></View>}
          </Row>
        </View>
      ))}
    </Card>
  );
}

export function Requests({ title, empty, scope }: WidgetProps) {
  const runtime = useRuntime();
  const requests = ((scope.requests ?? []) as MyRequest[]).filter((r) => r.status === 'open');
  return (
    <Card title={title} testID="requests">
      {!requests.length && <Empty>{empty || 'Nothing is waiting for you.'}</Empty>}
      {requests.map((r, i) => <View key={r.id}>{i > 0 && <Divider />}<Row icon="bell-ring" iconTone="warning" title={r.kind === 'screen' && r.case ? `Continue: ${r.case.title}` : r.title} subtitle={r.kind === 'screen' ? r.title : r.case?.title ?? r.description ?? ''} chevron onPress={() => (r.case ? runtime.openCase(r.case.id, r.journey) : runtime.openPage('__requests'))} /></View>)}
    </Card>
  );
}

export function Notifications({ title, limit, scope }: WidgetProps) {
  const runtime = useRuntime();
  const list = ((scope.notifications ?? []) as NotificationItem[]).slice(0, Number(limit) > 0 ? Number(limit) : 10);
  return (
    <Card title={title} testID="notifications">
      {!list.length && <Empty>No messages yet.</Empty>}
      {list.map((n, i) => <View key={n.id}>{i > 0 && <Divider />}<Row icon="inbox" iconTone={n.read ? 'muted' : 'primary'} title={n.title} subtitle={[n.body, formatRelative(n.createdAt)].filter(Boolean).join('\n')}
        onPress={n.link?.page ? () => runtime.openPage(n.link!.page!, n.link!.params ?? {}) : n.link?.caseId ? () => runtime.openCase(n.link!.caseId!) : undefined} /></View>)}
    </Card>
  );
}

export function ActionButton(props: WidgetProps) {
  const link = useLink();
  const p = useProps(props);
  const raw = own(props);
  const variant = (['primary', 'secondary', 'outline', 'accent', 'ghost'].includes(raw.style) ? raw.style : 'primary') as ButtonVariant;
  return (
    <View style={{ flexDirection: 'row', justifyContent: raw.align === 'center' ? 'center' : raw.align === 'right' ? 'flex-end' : 'flex-start' }}>
      <View style={raw.width === 'full' ? { flex: 1 } : undefined}><KitButton testID="app-button" label={String(p.label ?? raw.label ?? 'Continue')} icon={raw.icon} variant={variant} size={raw.size ?? 'lg'} full={raw.width === 'full'} busy={!!raw.journey && link.starting === raw.journey} disabled={!link.has(raw)} onPress={() => void link.go(raw, null, props.scope)} /></View>
    </View>
  );
}

export function FloatingButton(props: WidgetProps) {
  const t = useTheme();
  const link = useLink();
  const p = useProps(props);
  const raw = own(props);
  const label = String(p.label ?? '').trim();
  const [background, color] = raw.color === 'accent' ? [t.accent, t.onAccent] : [t.primary, t.onPrimary];
  const side = raw.position === 'bottom-left' ? { left: 18 } : raw.position === 'bottom-center' ? { left: 0, right: 0, alignItems: 'center' as const } : { right: 18 };
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', bottom: 18, ...side }}>
      <Pressable testID="app-fab" accessibilityRole="button" accessibilityLabel={label || 'Action'} disabled={!!link.starting || !link.has(raw)} onPress={() => void link.go(raw, null, props.scope)}
        style={({ pressed }) => ({ height: 56, minWidth: 56, borderRadius: 28, paddingHorizontal: label ? 22 : 16, backgroundColor: background, flexDirection: 'row', gap: 10, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.85 : 1, shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 6 })}>
        <Icon name={raw.icon || 'plus'} color={color} size={22} />{!!label && <Text variant="label" color={color} style={{ fontWeight: '700', fontSize: 15.5 }}>{label}</Text>}
      </Pressable>
    </View>
  );
}

export function QrCode(props: WidgetProps) {
  const p = useProps(props);
  const [copied, setCopied] = useState(false);
  const text = (v: unknown) => (v === undefined || v === null ? '' : String(v).trim());
  const payload = useMemo(() => {
    try {
      if (p.kind === 'emv') return text(p.account) && text(p.name) ? buildEmvPayload({ gui: text(p.accountScheme) || 'br.gov.bcb.pix', account: text(p.account), name: text(p.name), city: text(p.city) || 'CITY', country: text(p.country) || undefined, currency: text(p.currency) || appCurrency(), amount: text(p.amount) || undefined, reference: text(p.reference) || undefined }) : null;
      if (p.kind === 'epc') return text(p.account) && text(p.name) ? buildEpcPayload({ name: text(p.name), iban: text(p.account), amount: text(p.amount) || undefined, reference: text(p.reference) || undefined }) : null;
      return text(p.value) || null;
    } catch { return null; }
  }, [p]);
  const code = useMemo(() => {
    if (!payload) return null;
    const qr = qrcode(0, 'M');
    qr.addData(unescape(encodeURIComponent(payload)), 'Byte');
    qr.make();
    const count = qr.getModuleCount();
    let d = '';
    for (let row = 0; row < count; row++) for (let col = 0; col < count; col++) if (qr.isDark(row, col)) d += `M${col} ${row}h1v1h-1z`;
    return { d, count };
  }, [payload]);
  const size = Math.max(96, Math.min(320, Number(props.size) || 200));
  return (
    <Card title={props.title} testID="qr-code">
      <View style={{ padding: 18, gap: 12, alignItems: 'center' }}>
        {code && <View style={{ padding: 10, backgroundColor: '#fff', borderRadius: 12 }}><Svg width={size} height={size} viewBox={`-1 -1 ${code.count + 2} ${code.count + 2}`}><Rect x={-1} y={-1} width={code.count + 2} height={code.count + 2} fill="#fff" /><Path d={code.d} fill="#0b1020" /></Svg></View>}
        {Number(p.amount) > 0 && <Text variant="figure">{formatAs(p.amount, 'money', p.kind === 'epc' ? 'EUR' : text(p.currency) || appCurrency())}</Text>}
        {!!p.text && <Text variant="label" muted style={{ textAlign: 'center' }}>{String(p.text)}</Text>}
        {!!payload && p.kind !== 'text' && <KitButton size="sm" variant="outline" icon={copied ? 'check' : 'copy'} label={copied ? 'Copied' : 'Copy the code'} onPress={() => { void Clipboard.setStringAsync(payload).then(() => setCopied(true)); }} />}
      </View>
    </Card>
  );
}
