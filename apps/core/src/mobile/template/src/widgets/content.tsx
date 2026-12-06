import { useState } from 'react';
import { Image as RNImage, Pressable, useWindowDimensions, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { Platform } from 'react-native';
import { resolveProps, useResolved } from '../lib/expressions';
import { appCurrency, formatAs } from '../lib/format';
import { useLink } from '../runtime/runtime';
import { mix, useTheme } from '../theme';
import { Icon } from '../ui/Icon';
import { Button, Card, Divider, Notice, RichText, Text } from '../ui/kit';
import { own, type WidgetProps } from './shared';

export const useProps = (props: WidgetProps) => useResolved(() => resolveProps(own(props), props.scope), [own(props), props.scope]) ?? {};
const allowed = (url: string) => /^https:\/\//.test(url) || /^http:\/\/localhost(:\d+)?\//.test(url);

export function Section({ title, description, layout, card, children }: WidgetProps) {
  const { width } = useWindowDimensions();
  const columns = layout === 'grid-4' ? 2 : layout === 'grid-2' || layout === 'grid-3' ? (width > 620 ? 2 : 1) : 1;
  const body = columns > 1
    ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -6 }}>{wrap(children, columns)}</View>
    : <View style={{ gap: 14 }}>{children}</View>;
  return (
    <Card bare={!card} style={card ? { padding: 16 } : undefined}>
      {!!title && <Text variant="heading" style={{ marginBottom: description ? 2 : 10 }}>{title}</Text>}
      {!!description && <Text variant="small" muted style={{ marginBottom: 10 }}>{description}</Text>}
      {body}
    </Card>
  );
}
function wrap(children: React.ReactNode, columns: number) {
  const list = Array.isArray(children) ? children.flat() : [children];
  return list.map((child, i) => <View key={i} style={{ width: `${100 / columns}%`, padding: 6 }}>{child}</View>);
}

export function Hero(props: WidgetProps) {
  const t = useTheme();
  const p = useProps(props);
  const value = p.value !== undefined && p.value !== null && p.value !== '' ? formatAs(p.value, p.format || 'text', p.currency || appCurrency()) : '';
  return (
    <View testID="hero" style={{ backgroundColor: t.primary, borderRadius: t.radius + 8, padding: 22, overflow: 'hidden', gap: 4 }}>
      <View style={{ position: 'absolute', right: -60, top: -80, width: 220, height: 220, borderRadius: 110, backgroundColor: mix(t.primary, '#ffffff', 0.16), opacity: 0.7 }} />
      <View style={{ position: 'absolute', left: -70, bottom: -110, width: 220, height: 220, borderRadius: 110, backgroundColor: mix(t.primary, '#000000', 0.18), opacity: 0.6 }} />
      {!!p.eyebrow && <Text variant="label" color={t.onPrimary} style={{ opacity: 0.85 }}>{String(p.eyebrow)}</Text>}
      {!!p.title && <Text variant="title" color={t.onPrimary}>{String(p.title)}</Text>}
      {!!value && <Text color={t.onPrimary} testID="hero-value" style={{ fontSize: 38, lineHeight: 46, fontWeight: '700', letterSpacing: -1, fontVariant: ['tabular-nums'] }}>{value}</Text>}
      {!!p.valueLabel && <Text variant="small" color={t.onPrimary} style={{ opacity: 0.8 }}>{String(p.valueLabel)}</Text>}
      {!!p.subtitle && <Text color={t.onPrimary} style={{ opacity: 0.9, marginTop: 6 }}>{String(p.subtitle)}</Text>}
    </View>
  );
}

export function Heading(props: WidgetProps) {
  const p = useProps(props);
  return <View style={{ paddingTop: 6 }}><Text variant="heading" style={{ fontSize: 18 }}>{String(p.text ?? '')}</Text>{!!p.subtitle && <Text variant="label" muted>{String(p.subtitle)}</Text>}</View>;
}
export function Paragraph(props: WidgetProps) {
  const p = useProps(props);
  return <RichText text={String(p.text ?? '')} muted={!!p.muted} />;
}

export function Callout(props: WidgetProps) {
  const t = useTheme();
  const p = useProps(props);
  const link = useLink();
  const tones: Record<string, [string, string, string]> = { info: [t.infoSoft, t.info, 'info'], success: [t.successSoft, t.success, 'circle-check'], warning: [t.warningSoft, t.warning, 'megaphone'], brand: [t.primarySoft, t.primary, 'sparkles'] };
  const [background, color, icon] = tones[String(p.tone ?? 'info')] ?? tones.info;
  const raw = own(props);
  return (
    <View testID="callout" style={{ backgroundColor: background, borderRadius: t.radius, padding: 16, gap: 12 }}>
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <Icon name={icon} color={color} size={22} />
        <View style={{ flex: 1, gap: 3 }}>{!!p.title && <Text variant="heading">{String(p.title)}</Text>}{!!p.text && <RichText text={String(p.text)} style={{ fontSize: 14 }} />}</View>
      </View>
      {!!p.action && link.has(raw) && <Button label={String(p.action)} size="md" busy={!!raw.journey && link.starting === raw.journey} onPress={() => void link.go(raw, null, props.scope)} />}
    </View>
  );
}

export function Picture({ url, alt, height }: WidgetProps) {
  const t = useTheme();
  if (!allowed(String(url ?? ''))) return null;
  return <RNImage source={{ uri: String(url) }} accessibilityLabel={String(alt ?? '')} resizeMode="cover" style={{ width: '100%', height: Number(height) || 200, borderRadius: t.radius }} />;
}

export function Faq({ title, items }: WidgetProps) {
  const t = useTheme();
  const [open, setOpen] = useState<number | null>(null);
  const list = (Array.isArray(items) ? items : []) as Array<{ question?: string; answer?: string }>;
  return (
    <Card title={title} testID="faq">
      {list.map((item, i) => (
        <View key={i}>
          {i > 0 && <Divider />}
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: open === i }} onPress={() => setOpen(open === i ? null : i)} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12, padding: 16 }}>
            <Text variant="label" style={{ flex: 1 }}>{item.question}</Text><Icon name={open === i ? 'chevron-up' : 'chevron-down'} size={18} color={t.muted} />
          </Pressable>
          {open === i && <View style={{ paddingHorizontal: 16, paddingBottom: 16 }}><RichText text={item.answer ?? ''} muted /></View>}
        </View>
      ))}
    </Card>
  );
}

export function Embed({ url, height, title }: WidgetProps) {
  const t = useTheme();
  const address = String(url ?? '');
  if (!allowed(address)) return null;
  if (Platform.OS === 'web') return <Notice>{`${title ?? 'This page'} is shown in the app.`}</Notice>;
  return <View style={{ height: Number(height) || 480, borderRadius: t.radius, overflow: 'hidden', borderWidth: 1, borderColor: t.border }}><WebView source={{ uri: address }} incognito /></View>;
}
