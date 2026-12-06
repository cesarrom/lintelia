import { useState } from 'react';
import { Modal, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '../theme';
import { Icon } from '../ui/Icon';
import { RichText, Text } from '../ui/kit';

interface Option { value: string; label: string }
/** A list to choose from, over the page. */
export function ChoiceInput({ label, options, value, onChange, error, help, required = true, testID }: { label: string; options: Option[]; value: string | undefined; onChange: (value: string) => void; error?: string; help?: string; required?: boolean; testID?: string }) {
  const t = useTheme();
  const [open, setOpen] = useState(false);
  const current = options.find((o) => o.value === value);
  return (
    <View style={{ gap: 6 }}>
      <Text variant="label">{label}{!required && <Text variant="label" muted> (optional)</Text>}</Text>
      <Pressable testID={testID} accessibilityRole="combobox" accessibilityLabel={label} onPress={() => setOpen(true)} style={{ minHeight: 48, borderWidth: 1, borderColor: error ? t.danger : t.border, backgroundColor: t.card, borderRadius: 10, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text style={{ fontSize: 16 }} muted={!current}>{current?.label ?? 'Choose…'}</Text><Icon name="chevron-down" size={18} color={t.muted} />
      </Pressable>
      {!!help && !error && <Text variant="small" muted>{help}</Text>}
      {!!error && <Text variant="small" color={t.danger}>{error}</Text>}
      <Modal visible={open} animationType="slide" transparent onRequestClose={() => setOpen(false)}>
        <Pressable style={{ flex: 1, backgroundColor: '#00000066' }} onPress={() => setOpen(false)} />
        <SafeAreaView edges={['bottom']} style={{ backgroundColor: t.card, maxHeight: '70%', borderTopLeftRadius: 20, borderTopRightRadius: 20 }}>
          <Text variant="heading" style={{ padding: 18 }}>{label}</Text>
          <ScrollView>{options.map((o) => <Pressable key={o.value} testID={`option-${o.value}`} accessibilityRole="button" onPress={() => { onChange(o.value); setOpen(false); }} style={({ pressed }) => ({ paddingHorizontal: 18, paddingVertical: 14, flexDirection: 'row', justifyContent: 'space-between', backgroundColor: pressed ? t.subtle : 'transparent' })}><Text style={{ fontSize: 16, flex: 1 }}>{o.label}</Text>{o.value === value && <Icon name="check" color={t.primary} />}</Pressable>)}</ScrollView>
        </SafeAreaView>
      </Modal>
    </View>
  );
}

/** Options side by side, all visible. */
export function RadioCards({ label, options, value, onChange, error, required = true, fieldKey }: { label: string; options: Option[]; value: string | undefined; onChange: (value: string) => void; error?: string; required?: boolean; fieldKey: string }) {
  const t = useTheme();
  return (
    <View style={{ gap: 8 }} accessibilityRole="radiogroup" accessibilityLabel={label}>
      <Text variant="label">{label}{!required && <Text variant="label" muted> (optional)</Text>}</Text>
      {options.map((o) => { const selected = o.value === value; return (
        <Pressable key={o.value} testID={`choice-${fieldKey}-${o.value}`} accessibilityRole="radio" accessibilityState={{ selected }} onPress={() => onChange(o.value)} style={{ flexDirection: 'row', gap: 12, alignItems: 'center', padding: 14, borderRadius: 12, borderWidth: selected ? 2 : 1, borderColor: selected ? t.primary : t.border, backgroundColor: selected ? t.primarySoft : t.card }}>
          <View style={{ width: 20, height: 20, borderRadius: 10, borderWidth: 1.5, borderColor: selected ? t.primary : t.muted, alignItems: 'center', justifyContent: 'center' }}>{selected && <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: t.primary }} />}</View>
          <View style={{ flex: 1 }}><RichText text={o.label} /></View>
        </Pressable>
      ); })}
      {!!error && <Text variant="small" color={t.danger}>{error}</Text>}
    </View>
  );
}
