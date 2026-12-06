import { useMemo, useRef, useState } from 'react';
import { PanResponder, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { captureRef } from 'react-native-view-shot';
import { upload } from '../api/uploads';
import { useTheme } from '../theme';
import { Icon } from '../ui/Icon';
import { Button, Text } from '../ui/kit';

/** A signature drawn with a finger, kept as an image that goes through the same checks as any file. */
export function SignatureField({ label, taskId, fieldKey, value, onChange, error }: { label: string; taskId: string; fieldKey: string; value: unknown; onChange: (fileIds: string[] | null) => void; error?: string }) {
  const t = useTheme();
  const pad = useRef<View>(null);
  const [strokes, setStrokes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const responder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true, onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: (e) => { const { locationX: x, locationY: y } = e.nativeEvent; setStrokes((s) => [...s, `M${x.toFixed(1)} ${y.toFixed(1)}l0.1 0.1`]); },
    onPanResponderMove: (e) => { const { locationX: x, locationY: y } = e.nativeEvent; setStrokes((s) => [...s.slice(0, -1), `${s.at(-1) ?? ''}L${x.toFixed(1)} ${y.toFixed(1)}`]); },
  }), []);
  const signed = Array.isArray(value) && value.length > 0;
  const save = async () => {
    setBusy(true); setProblem(null);
    const uri = await captureRef(pad, { format: 'png', quality: 1, result: 'tmpfile' }).catch(() => null);
    const result = uri ? await upload(taskId, fieldKey, { uri: uri.startsWith('/') ? `file://${uri}` : uri, name: 'signature.png', type: 'image/png' }) : { status: 'error' as const, message: 'The signature could not be saved' };
    if (result.status === 'available') onChange([result.fileId]); else setProblem(result.message);
    setBusy(false);
  };
  const clear = () => { setStrokes([]); onChange(null); };
  return (
    <View style={{ gap: 8 }}>
      <Text variant="label">{label}</Text>
      {signed ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 14, borderRadius: 12, backgroundColor: t.successSoft }}>
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}><Icon name="circle-check" color={t.success} size={18} /><Text variant="label">Signed</Text></View>
          <Button size="sm" variant="ghost" label="Sign again" onPress={clear} />
        </View>
      ) : (
        <>
          <View ref={pad} collapsable={false} {...responder.panHandlers} style={{ height: 170, borderRadius: 12, borderWidth: 1.5, borderStyle: 'dashed', borderColor: error ? t.danger : t.border, backgroundColor: '#fff' }}>
            <Svg width="100%" height="100%" pointerEvents="none">{strokes.map((d, i) => <Path key={i} d={d} stroke="#111827" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" fill="none" />)}</Svg>
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}><Button size="md" label="Use this signature" busy={busy} disabled={!strokes.length} onPress={() => void save()} /><Button size="md" variant="ghost" label="Clear" disabled={!strokes.length} onPress={clear} /></View>
        </>
      )}
      {!!(problem || error) && <Text variant="small" color={t.danger}>{problem ?? error}</Text>}
    </View>
  );
}
