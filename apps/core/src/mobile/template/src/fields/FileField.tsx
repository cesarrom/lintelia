import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { useState } from 'react';
import { ActivityIndicator, Platform, Pressable, View } from 'react-native';
import { upload, type Picked } from '../api/uploads';
import { useTheme } from '../theme';
import { Icon } from '../ui/Icon';
import { Button, Text } from '../ui/kit';

interface Item { key: string; name: string; status: 'uploading' | 'checking' | 'available' | 'rejected' | 'error'; fileId?: string; message?: string }

/** Files and photos: sent to the institution, checked for viruses, then attached. */
export function FileField({ label, taskId, fieldKey, onChange, error, help, required = true, capture }: { label: string; taskId: string; fieldKey: string; onChange: (fileIds: string[]) => void; error?: string; help?: string; required?: boolean; capture?: 'environment' | 'user' }) {
  const t = useTheme();
  const [items, setItems] = useState<Item[]>([]);
  const put = (change: (list: Item[]) => Item[]) => setItems((list) => { const next = change(list); onChange(next.filter((i) => i.fileId && i.status === 'available').map((i) => i.fileId!)); return next; });
  const send = async (file: Picked) => {
    const key = `${file.name}-${Date.now()}-${Math.random()}`;
    put((l) => [...l, { key, name: file.name, status: 'uploading' }]);
    const result = await upload(taskId, fieldKey, file, () => put((l) => l.map((i) => (i.key === key ? { ...i, status: 'checking' } : i))));
    put((l) => l.map((i) => (i.key === key ? { ...i, ...result } : i)));
  };
  const pick = async () => {
    const result = await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'image/*'], multiple: true, copyToCacheDirectory: true });
    if (!result.canceled) for (const a of result.assets) void send({ uri: a.uri, name: a.name, type: a.mimeType ?? 'application/octet-stream' });
  };
  const photo = async () => {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) return;
    const result = await ImagePicker.launchCameraAsync({ quality: 0.8, cameraType: capture === 'user' ? ImagePicker.CameraType.front : ImagePicker.CameraType.back });
    if (!result.canceled) for (const a of result.assets) void send({ uri: a.uri, name: a.fileName ?? 'photo.jpg', type: a.mimeType ?? 'image/jpeg' });
  };
  return (
    <View style={{ gap: 8 }}>
      <Text variant="label">{label}{!required && <Text variant="label" muted> (optional)</Text>}</Text>
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        {Platform.OS !== 'web' && <Button size="md" variant={capture ? 'primary' : 'outline'} icon="camera" label="Take a photo" onPress={() => void photo()} />}
        <Button size="md" variant="outline" icon="upload" label="Choose a file" testID={`file-${fieldKey}`} onPress={() => void pick()} />
      </View>
      {items.map((i) => (
        <View key={i.key} style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
          {i.status === 'uploading' || i.status === 'checking' ? <ActivityIndicator size="small" color={t.primary} /> : <Icon name={i.status === 'available' ? 'circle-check' : 'shield-alert'} size={18} color={i.status === 'available' ? t.success : t.danger} />}
          <View style={{ flex: 1 }}><Text variant="label" numberOfLines={1}>{i.name}</Text><Text variant="small" muted>{i.status === 'uploading' ? 'Sending…' : i.status === 'checking' ? 'Checking for viruses…' : i.status === 'available' ? 'Checked' : i.message}</Text></View>
          {i.status !== 'uploading' && i.status !== 'checking' && <Pressable accessibilityLabel={`Remove ${i.name}`} hitSlop={10} onPress={() => put((l) => l.filter((x) => x.key !== i.key))}><Icon name="x" size={18} color={t.muted} /></Pressable>}
        </View>
      ))}
      {!!help && !error && <Text variant="small" muted>{help}</Text>}
      {!!error && <Text variant="small" color={t.danger}>{error}</Text>}
    </View>
  );
}
