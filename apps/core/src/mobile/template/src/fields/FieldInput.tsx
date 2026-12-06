import Slider from '@react-native-community/slider';
import { View } from 'react-native';
import { evaluate, useResolved } from '../lib/expressions';
import { currencySymbol, formatAs } from '../lib/format';
import type { ScreenField } from '../runtime/types';
import { useTheme } from '../theme';
import { Checkbox, Input, Text } from '../ui/kit';
import { ChoiceInput, RadioCards } from './ChoiceInput';
import { DateField } from './DateField';
import { FileField } from './FileField';
import { ScanField } from './ScanField';
import { SignatureField } from './SignatureField';

/** One field of a journey's screen. */
export function FieldInput({ field, value, onChange, error, taskId, scope }: { field: ScreenField; value: unknown; onChange: (value: unknown) => void; error?: string; taskId: string; scope: Record<string, unknown> }) {
  const t = useTheme();
  const text = value === undefined || value === null ? '' : String(value);
  const common = { label: field.label, required: !!field.required, error, help: field.help, placeholder: field.placeholder, testID: `input-${field.key}` };
  switch (field.type) {
    case 'display': return <Display field={field} scope={scope} />;
    case 'textarea': return <Input {...common} multiline value={text} onChangeText={onChange} />;
    case 'email': return <Input {...common} keyboardType="email-address" autoCapitalize="none" autoComplete="email" value={text} onChangeText={onChange} />;
    case 'phone': return <Input {...common} keyboardType="phone-pad" autoComplete="tel" value={text} onChangeText={onChange} />;
    case 'number': return <Input {...common} keyboardType="decimal-pad" value={text} onChangeText={(v) => onChange(v.replace(',', '.'))} />;
    case 'money': return <Input {...common} label={`${field.label} (${currencySymbol()})`} keyboardType="decimal-pad" placeholder={field.placeholder ?? '0.00'} value={text} onChangeText={(v) => onChange(v.replace(',', '.').replace(/[^0-9.]/g, ''))} />;
    case 'otp': return <Input {...common} keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" secureTextEntry={field.secret} maxLength={field.length ?? 6} value={text} onChangeText={(v) => onChange(v.replace(/\D/g, ''))} style={{ letterSpacing: 10, fontSize: 22, textAlign: 'center' }} />;
    case 'date': return <DateField {...common} value={text} onChange={onChange} />;
    case 'select': return <ChoiceInput {...common} options={field.options ?? []} value={text} onChange={onChange} />;
    case 'choice': return <RadioCards {...common} fieldKey={field.key} options={field.options ?? []} value={text} onChange={onChange} />;
    case 'checkbox': return <Checkbox testID={`input-${field.key}`} label={field.label} checked={value === true} onChange={onChange} error={error} />;
    case 'file': return <FileField {...common} taskId={taskId} fieldKey={field.key} capture={field.capture} onChange={onChange} />;
    case 'signature': return <SignatureField label={field.label} taskId={taskId} fieldKey={field.key} value={value} onChange={onChange} error={error} />;
    case 'scan': return <ScanField field={field} value={text} onChange={onChange} error={error} />;
    case 'slider': {
      const min = field.min ?? 0;
      const max = field.max ?? 100;
      const now = text !== '' && Number.isFinite(Number(value)) ? Number(value) : min;
      const shown = (n: number) => formatAs(n, ['money', 'percent', 'number'].includes(field.format ?? '') ? field.format : 'number');
      return (
        <View style={{ gap: 6 }}>
          <Text variant="label">{field.label}</Text>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}><Text variant="figure" testID={`slider-value-${field.key}`}>{shown(now)}</Text><Text variant="small" muted>{shown(min)} – {shown(max)}</Text></View>
          <Slider testID={`input-${field.key}`} accessibilityLabel={field.label} minimumValue={min} maximumValue={max} step={field.step ?? 1} value={now} onValueChange={onChange} minimumTrackTintColor={t.primary} maximumTrackTintColor={t.border} thumbTintColor={t.primary} />
          {!!error && <Text variant="small" color={t.danger}>{error}</Text>}
        </View>
      );
    }
    default: return <Input {...common} value={text} onChangeText={onChange} />;
  }
}

function Display({ field, scope }: { field: ScreenField; scope: Record<string, unknown> }) {
  const t = useTheme();
  const value = useResolved(() => evaluate(field.expression ?? '', scope), [field.expression, scope]);
  const shown = value === undefined || value === null || value === '' || (typeof value === 'number' && !Number.isFinite(value)) ? '—' : formatAs(value, field.format ?? 'text');
  return <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', padding: 14, borderRadius: 12, backgroundColor: t.subtle }}><Text variant="label" muted>{field.label}</Text><Text variant="heading" testID={`display-${field.key}`}>{shown}</Text></View>;
}
