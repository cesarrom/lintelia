import * as Crypto from 'expo-crypto';
import { File } from 'expo-file-system';
import { Platform } from 'react-native';
import { api, messageOf } from './client';

export interface Picked { uri: string; name: string; type: string }
export type UploadResult = { status: 'available'; fileId: string } | { status: 'rejected' | 'error'; message: string };

const bytesOf = async (uri: string): Promise<Uint8Array> => {
  if (Platform.OS === 'web' || !uri.startsWith('file:')) return new Uint8Array(await (await fetch(uri)).arrayBuffer());
  return new File(uri).bytes();
};
const hex = (buffer: ArrayBuffer) => Array.from(new Uint8Array(buffer)).map((b) => b.toString(16).padStart(2, '0')).join('');

/** One file through the institution's intake: bytes to the signed address, then the verdict (virus scan, sanitisation). */
export async function upload(taskId: string, itemKey: string, file: Picked, onChecking?: () => void): Promise<UploadResult> {
  try {
    const bytes = await bytesOf(file.uri);
    const data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const sha256 = hex(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, data));
    const intent = await api.post<{ id: string; upload: { url: string; headers: Record<string, string> } }>('/uploads', {
      purpose: 'client_request_item', taskId, itemKey, name: file.name, size: bytes.byteLength, type: file.type || 'application/octet-stream', sha256,
    });
    const put = await fetch(intent.upload.url, { method: 'PUT', headers: intent.upload.headers, body: data });
    if (!put.ok) throw new Error(`The upload failed (${put.status})`);
    await api.post(`/uploads/${intent.id}/complete`);
    onChecking?.();
    for (let i = 0; i < 120; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      const state = await api.get<{ status: string; fileId?: string; rejectionReason?: string }>(`/uploads/${intent.id}`);
      if (state.status === 'available' && state.fileId) return { status: 'available', fileId: state.fileId };
      if (state.status === 'rejected') return { status: 'rejected', message: state.rejectionReason === 'processing_failed' ? 'We could not check this file, please try again' : state.rejectionReason ?? 'Not accepted' };
    }
    return { status: 'error', message: 'Still being checked, try again in a minute' };
  } catch (error) {
    return { status: 'error', message: messageOf(error) };
  }
}
