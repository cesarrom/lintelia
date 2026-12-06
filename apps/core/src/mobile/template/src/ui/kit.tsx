import { Fragment, type ReactNode } from 'react';
import { ActivityIndicator, Linking, Pressable, Text as RNText, TextInput, View, type StyleProp, type TextInputProps, type TextProps, type TextStyle, type ViewStyle } from 'react-native';
import { useTheme } from '../theme';
import { Icon } from './Icon';

/** The pieces every screen is made of, in the institution's colours. */

type Variant = 'title' | 'heading' | 'body' | 'label' | 'small' | 'figure';
const SIZES: Record<Variant, TextStyle> = {
  title: { fontSize: 26, fontWeight: '700', letterSpacing: -0.5, lineHeight: 32 }, heading: { fontSize: 16, fontWeight: '600', letterSpacing: -0.2 }, body: { fontSize: 15, lineHeight: 22 },
  label: { fontSize: 14, fontWeight: '500' }, small: { fontSize: 12.5, lineHeight: 17 }, figure: { fontSize: 26, fontWeight: '700', letterSpacing: -0.5, fontVariant: ['tabular-nums'] },
};
export function Text({ variant = 'body', muted, color, style, ...props }: TextProps & { variant?: Variant; muted?: boolean; color?: string }) {
  const t = useTheme();
  return <RNText {...props} style={[{ color: color ?? (muted ? t.muted : t.text), fontFamily: t.font }, SIZES[variant], style]} />;
}

export function Card({ title, action, children, style, bare, testID }: { title?: string; action?: ReactNode; children?: ReactNode; style?: StyleProp<ViewStyle>; bare?: boolean; testID?: string }) {
  const t = useTheme();
  return (
    <View testID={testID} style={[!bare && { backgroundColor: t.card, borderRadius: t.radius, borderWidth: 1, borderColor: t.border, overflow: 'hidden' }, style]}>
      {(title || action) && (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: bare ? 2 : 16, paddingTop: bare ? 0 : 14, paddingBottom: bare ? 10 : 10 }}>
          {title ? <Text variant="heading" accessibilityRole="header">{title}</Text> : <View />}{action}
        </View>
      )}
      {children}
    </View>
  );
}
export const Divider = () => { const t = useTheme(); return <View style={{ height: 1, backgroundColor: t.border }} />; };
export const Empty = ({ children }: { children: ReactNode }) => <View style={{ padding: 24 }}><Text variant="label" muted style={{ textAlign: 'center' }}>{children}</Text></View>;

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'accent' | 'danger';
export function Button({ label, onPress, variant = 'primary', size = 'lg', icon, busy, disabled, full, testID }: { label: string; onPress?: () => void; variant?: ButtonVariant; size?: 'sm' | 'md' | 'lg'; icon?: string; busy?: boolean; disabled?: boolean; full?: boolean; testID?: string }) {
  const t = useTheme();
  const colors: Record<ButtonVariant, [string, string, string]> = {
    primary: [t.primary, t.onPrimary, t.primary], secondary: [t.subtle, t.text, t.subtle], outline: [t.card, t.text, t.border], ghost: ['transparent', t.primary, 'transparent'], accent: [t.accent, t.onAccent, t.accent], danger: [t.danger, '#ffffff', t.danger],
  };
  const [background, color, border] = colors[variant];
  const height = size === 'sm' ? 36 : size === 'md' ? 44 : 50;
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityState={{ disabled: !!disabled || !!busy, busy: !!busy }} disabled={disabled || busy} onPress={onPress}
      style={({ pressed }) => ({ height, paddingHorizontal: size === 'sm' ? 14 : 20, borderRadius: t.buttonRadius, backgroundColor: background, borderWidth: 1, borderColor: border, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, opacity: disabled ? 0.5 : pressed ? 0.85 : 1, alignSelf: full ? 'stretch' : 'auto' })}>
      {busy ? <ActivityIndicator size="small" color={color} /> : icon ? <Icon name={icon} size={size === 'sm' ? 15 : 18} color={color} /> : null}
      <Text variant="label" color={color} style={{ fontWeight: '600', fontSize: size === 'sm' ? 13.5 : 15.5 }}>{label}</Text>
    </Pressable>
  );
}

export function IconTile({ name, size = 40, tone = 'primary' }: { name?: string | null; size?: number; tone?: 'primary' | 'success' | 'warning' | 'muted' }) {
  const t = useTheme();
  const [background, color] = { primary: [t.primarySoft, t.primary], success: [t.successSoft, t.success], warning: [t.warningSoft, t.warning], muted: [t.subtle, t.muted] }[tone];
  return <View style={{ width: size, height: size, borderRadius: size / 3.2, backgroundColor: background, alignItems: 'center', justifyContent: 'center' }}><Icon name={name} size={size * 0.45} color={color} /></View>;
}

export function Row({ icon, iconTone, title, subtitle, value, chevron, onPress, testID, children }: { icon?: string | null; iconTone?: 'primary' | 'success' | 'warning' | 'muted'; title: string; subtitle?: string; value?: ReactNode; chevron?: boolean; onPress?: () => void; testID?: string; children?: ReactNode }) {
  const t = useTheme();
  return (
    <Pressable testID={testID} disabled={!onPress} accessibilityRole={onPress ? 'button' : undefined} onPress={onPress} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12, backgroundColor: pressed ? t.subtle : 'transparent' })}>
      {!!icon && <IconTile name={icon} tone={iconTone} size={38} />}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text variant="label" numberOfLines={1} style={{ fontSize: 15 }}>{title}</Text>
        {!!subtitle && <Text variant="small" muted numberOfLines={2}>{subtitle}</Text>}
        {children}
      </View>
      {typeof value === 'string' ? <Text variant="label" style={{ fontVariant: ['tabular-nums'] }}>{value}</Text> : value}
      {chevron && <Icon name="chevron-right" size={18} color={t.muted} />}
    </Pressable>
  );
}

export function Badge({ label, tone = 'primary' }: { label: string; tone?: 'primary' | 'success' | 'warning' | 'danger' | 'muted' }) {
  const t = useTheme();
  const [background, color] = { primary: [t.primarySoft, t.primary], success: [t.successSoft, t.success], warning: [t.warningSoft, t.warning], danger: [t.dangerSoft, t.danger], muted: [t.subtle, t.muted] }[tone];
  return <View style={{ backgroundColor: background, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3, alignSelf: 'flex-start' }}><Text variant="small" color={color} style={{ fontWeight: '600', fontSize: 11.5 }}>{label}</Text></View>;
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'danger' | 'success'; children: ReactNode }) {
  const t = useTheme();
  const [background, color] = { info: [t.infoSoft, t.info], danger: [t.dangerSoft, t.danger], success: [t.successSoft, t.success] }[tone];
  return <View accessibilityRole="alert" style={{ backgroundColor: background, borderRadius: 10, padding: 12 }}><Text variant="label" color={color}>{children}</Text></View>;
}

export function Input({ label, error, help, required = true, style, ...props }: TextInputProps & { label?: string; error?: string; help?: string; required?: boolean }) {
  const t = useTheme();
  return (
    <View style={{ gap: 6 }}>
      {!!label && <Text variant="label">{label}{!required && <Text variant="label" muted> (optional)</Text>}</Text>}
      <TextInput accessibilityLabel={label} placeholderTextColor={t.muted} {...props}
        style={[{ minHeight: 48, borderWidth: 1, borderColor: error ? t.danger : t.border, backgroundColor: t.card, borderRadius: 10, paddingHorizontal: 14, fontSize: 16, color: t.text, fontFamily: t.font }, props.multiline && { minHeight: 104, paddingTop: 12, textAlignVertical: 'top' }, style]} />
      {!!help && !error && <Text variant="small" muted>{help}</Text>}
      {!!error && <Text variant="small" color={t.danger}>{error}</Text>}
    </View>
  );
}

export function Checkbox({ label, checked, onChange, error, testID }: { label: ReactNode; checked: boolean; onChange: (checked: boolean) => void; error?: string; testID?: string }) {
  const t = useTheme();
  return (
    <View style={{ gap: 4 }}>
      <Pressable testID={testID} accessibilityRole="checkbox" accessibilityState={{ checked }} onPress={() => onChange(!checked)} style={{ flexDirection: 'row', gap: 12, padding: 14, borderRadius: 12, borderWidth: 1, borderColor: error ? t.danger : t.border, backgroundColor: t.card }}>
        <View style={{ width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, borderColor: checked ? t.primary : t.muted, backgroundColor: checked ? t.primary : 'transparent', alignItems: 'center', justifyContent: 'center' }}>{checked && <Icon name="check" size={15} color={t.onPrimary} />}</View>
        <View style={{ flex: 1 }}>{typeof label === 'string' ? <Text variant="label" style={{ fontWeight: '400', lineHeight: 21 }}>{label}</Text> : label}</View>
      </Pressable>
      {!!error && <Text variant="small" color={t.danger}>{error}</Text>}
    </View>
  );
}

/** **bold**, [label](https://…), paragraphs and "- item" lists. Text only. */
export function RichText({ text, muted, style }: { text: string; muted?: boolean; style?: StyleProp<TextStyle> }) {
  const t = useTheme();
  const inline = (s: string) => s.split(/(\*\*[^*]+\*\*|\[[^\]]+\]\([^)\s]+\))/g).map((part, i) => {
    const bold = part.match(/^\*\*([^*]+)\*\*$/);
    if (bold) return <RNText key={i} style={{ fontWeight: '700' }}>{bold[1]}</RNText>;
    const link = part.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
    if (link && /^(https:\/\/|mailto:|tel:)/.test(link[2])) return <RNText key={i} accessibilityRole="link" style={{ color: t.primary, fontWeight: '600' }} onPress={() => void Linking.openURL(link[2])}>{link[1]}</RNText>;
    return <Fragment key={i}>{part}</Fragment>;
  });
  const blocks = text.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
  return (
    <View style={{ gap: 10 }}>
      {blocks.map((block, i) => {
        const lines = block.split('\n');
        if (lines.every((l) => /^\s*[-*]\s+/.test(l))) return <View key={i} style={{ gap: 4 }}>{lines.map((l, j) => <View key={j} style={{ flexDirection: 'row', gap: 8 }}><Text muted={muted}>•</Text><Text muted={muted} style={[{ flex: 1 }, style]}>{inline(l.replace(/^\s*[-*]\s+/, ''))}</Text></View>)}</View>;
        return <Text key={i} muted={muted} style={style}>{inline(block)}</Text>;
      })}
    </View>
  );
}

export const Loading = () => { const t = useTheme(); return <View style={{ padding: 40, alignItems: 'center' }}><ActivityIndicator color={t.primary} /></View>; };
