import { View } from 'react-native';
import { parsePaymentCode } from '../lib/payment-codes';
import { formatAs } from '../lib/format';
import type { ScreenField } from '../runtime/types';
import { Input, Notice } from '../ui/kit';

/** In a browser (previews) the code is typed: the camera is for the installed app. */
export function ScanField({ field, value, onChange, error }: { field: ScreenField; value: string; onChange: (value: string) => void; error?: string }) {
  const details = value && field.parse && field.parse !== 'raw' ? parsePaymentCode(value, field.parse) : null;
  return (
    <View style={{ gap: 8 }}>
      <Input label={field.label} required={!!field.required} error={error} help={field.help} testID={`input-${field.key}`} multiline value={value} placeholder={field.placeholder ?? 'Paste or type the code'} onChangeText={onChange} />
      {details && !details.valid && <Notice tone="danger">{details.problem ?? 'This code cannot be read'}</Notice>}
      {details?.valid && details.amount !== undefined && <Notice tone="success">{`${details.payee ?? ''} ${formatAs(details.amount, 'money', details.currency)}`}</Notice>}
    </View>
  );
}
