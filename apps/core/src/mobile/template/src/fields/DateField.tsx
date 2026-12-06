import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { useState } from 'react';
import { Modal, Platform, Pressable, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { formatAs } from '../lib/format';
import { useTheme } from '../theme';
import { Icon } from '../ui/Icon';
import { Button, Input, Text } from '../ui/kit';

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const parse = (v: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v); return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null; };

/** A calendar date, kept as yyyy-mm-dd. */
export function DateField({ label, value, onChange, error, help, required = true }: { label: string; value: string; onChange: (value: string) => void; error?: string; help?: string; required?: boolean }) {
  const t = useTheme();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Date>(parse(value) ?? new Date());
  if (Platform.OS === 'web') return <Input label={label} required={required} error={error} help={help} placeholder="yyyy-mm-dd" value={value} onChangeText={onChange} />;
  const press = () => {
    if (Platform.OS === 'android') DateTimePickerAndroid.open({ value: parse(value) ?? new Date(), mode: 'date', onChange: (event, date) => { if (event.type === 'set' && date) onChange(iso(date)); } });
    else setOpen(true);
  };
  return (
    <View style={{ gap: 6 }}>
      <Text variant="label">{label}{!required && <Text variant="label" muted> (optional)</Text>}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={press} style={{ minHeight: 48, borderWidth: 1, borderColor: error ? t.danger : t.border, backgroundColor: t.card, borderRadius: 10, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text style={{ fontSize: 16 }} muted={!value}>{value ? formatAs(value, 'date') : 'Choose a date'}</Text><Icon name="calendar" size={18} color={t.muted} />
      </Pressable>
      {!!help && !error && <Text variant="small" muted>{help}</Text>}
      {!!error && <Text variant="small" color={t.danger}>{error}</Text>}
      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <Pressable style={{ flex: 1, backgroundColor: '#00000066' }} onPress={() => setOpen(false)} />
        <SafeAreaView edges={['bottom']} style={{ backgroundColor: t.card, padding: 16, gap: 10 }}>
          <DateTimePicker value={draft} mode="date" display="spinner" onChange={(_, date) => date && setDraft(date)} />
          <Button label="Done" onPress={() => { onChange(iso(draft)); setOpen(false); }} />
        </SafeAreaView>
      </Modal>
    </View>
  );
}
