import { CameraView, useCameraPermissions, type BarcodeType } from 'expo-camera';
import { useState } from 'react';
import { Modal, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { formatAs } from '../lib/format';
import { parsePaymentCode } from '../lib/payment-codes';
import type { ScreenField } from '../runtime/types';
import { useTheme } from '../theme';
import { Icon } from '../ui/Icon';
import { Button, Input, Notice, Text } from '../ui/kit';

/** A QR code or barcode read with the camera, or typed; payment codes show who is paid and how much. */
export function ScanField({ field, value, onChange, error }: { field: ScreenField; value: string; onChange: (value: string) => void; error?: string }) {
  const t = useTheme();
  const [permission, ask] = useCameraPermissions();
  const [open, setOpen] = useState(false);
  const [typing, setTyping] = useState(false);
  const types: BarcodeType[] = field.scanCodes === 'barcode' ? ['ean13', 'ean8', 'code128', 'code39', 'upc_a', 'upc_e', 'itf14', 'pdf417'] : field.scanCodes === 'any' ? ['qr', 'ean13', 'ean8', 'code128', 'code39', 'pdf417', 'datamatrix'] : ['qr'];
  const details = value && field.parse && field.parse !== 'raw' ? parsePaymentCode(value, field.parse) : null;
  const scan = async () => { const granted = permission?.granted || (await ask()).granted; if (granted) setOpen(true); else setTyping(true); };
  return (
    <View style={{ gap: 8 }}>
      <Text variant="label">{field.label}{!field.required && <Text variant="label" muted> (optional)</Text>}</Text>
      {!!value && !typing && (
        <View style={{ padding: 14, borderRadius: 12, backgroundColor: t.successSoft, gap: 3 }}>
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}><Icon name="circle-check" color={t.success} size={18} /><Text variant="label">{details?.payee ?? 'Code read'}</Text></View>
          {details?.amount !== undefined && <Text variant="figure">{formatAs(details.amount, 'money', details.currency)}</Text>}
          <Text variant="small" muted numberOfLines={1}>{details?.account ?? value}</Text>
        </View>
      )}
      {details && !details.valid && <Notice tone="danger">{details.problem ?? 'This code cannot be read'}</Notice>}
      {typing && <Input accessibilityLabel={field.label} multiline value={value} placeholder={field.placeholder ?? 'Paste or type the code'} onChangeText={onChange} />}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button size="md" icon="scan-line" label={value ? 'Scan again' : 'Scan'} onPress={() => void scan()} />
        <Button size="md" variant="ghost" label={typing ? 'Use the camera' : 'Type it'} onPress={() => setTyping(!typing)} />
      </View>
      {!!field.help && !error && <Text variant="small" muted>{field.help}</Text>}
      {!!error && <Text variant="small" color={t.danger}>{error}</Text>}
      <Modal visible={open} animationType="slide" onRequestClose={() => setOpen(false)}>
        <View style={{ flex: 1, backgroundColor: '#000' }}>
          <CameraView style={{ flex: 1 }} facing="back" barcodeScannerSettings={{ barcodeTypes: types }} onBarcodeScanned={({ data }) => { onChange(data); setOpen(false); setTyping(false); }} />
          <SafeAreaView style={{ position: 'absolute', left: 20, right: 20, bottom: 20 }}><Button variant="secondary" label="Close" onPress={() => setOpen(false)} /></SafeAreaView>
        </View>
      </Modal>
    </View>
  );
}
