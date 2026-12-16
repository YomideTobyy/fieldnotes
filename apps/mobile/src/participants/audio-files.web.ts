import { RecordingPresets, type RecordingOptions } from 'expo-audio';
import { t } from '../i18n';

// Continuous interview audio in the web build (used for testing in a browser). The browser
// records into memory and gives a "blob:" address; it lasts only until the
// page is reloaded, so on the web a recording must be sent before that (the
// sender marks a lost one as failed). Phones keep real files (audio-files.ts).

export const RECORDING_OPTIONS: RecordingOptions = {
  ...RecordingPresets.HIGH_QUALITY,
  numberOfChannels: 1,
  bitRate: 64_000,
};

export const RECORDING_MIME_TYPE = 'audio/webm';

export function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('');
}

export interface KeptRecording {
  uri: string;
  mimeType: string;
  byteSize: number;
  sha256: string;
}

export async function keepRecording(tempUri: string, _id: string): Promise<KeptRecording> {
  const blob = await (await fetch(tempUri)).blob();
  const bytes = new Uint8Array(await blob.arrayBuffer());
  // Safari records MP4; the others WebM.
  const mimeType = blob.type.startsWith('audio/mp4') ? 'audio/mp4' : RECORDING_MIME_TYPE;
  return {
    uri: tempUri,
    mimeType,
    byteSize: bytes.length,
    sha256: toHex(await crypto.subtle.digest('SHA-256', bytes)),
  };
}

export async function readRecording(uri: string): Promise<Uint8Array> {
  const response = await fetch(uri);
  if (!response.ok) throw new Error(t('interview.recordingGone'));
  return new Uint8Array(await response.arrayBuffer());
}

export function deleteRecordingFile(uri: string): void {
  try {
    URL.revokeObjectURL(uri);
  } catch {
    // Nothing to free.
  }
}
