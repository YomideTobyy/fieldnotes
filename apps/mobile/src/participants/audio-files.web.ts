import { RecordingPresets, type RecordingOptions } from 'expo-audio';
import type { SendFile } from '../api/client';
import type { AudioFiles } from '../recording/save-recording';

// Interview audio in the web build (used for testing in a browser). The
// browser records into memory and gives a "blob:" address when stopped; it
// lasts only until the page is reloaded. So here nothing can be recovered
// after a reload, and each start and stop makes its own file (the interview
// then has several parts). Phones keep real files (audio-files.ts).

export const KEEPS_PIECES = false;

export function recordingOptions(_fileName: string): RecordingOptions {
  return { ...RecordingPresets.HIGH_QUALITY, numberOfChannels: 1, bitRate: 64_000 };
}

export const audioFiles: AudioFiles = {
  open: () => null,
  create: () => {
    throw new Error('not used in the web build');
  },
  fingerprint: async () => {
    throw new Error('not used in the web build');
  },
  remove: deleteRecordingFile,
};

const toHex = (buffer: ArrayBuffer): string => Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('');

export async function keepRecording(tempUri: string): Promise<{ uri: string; mimeType: string; byteSize: number; sha256: string }> {
  const blob = await (await fetch(tempUri)).blob();
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return {
    uri: tempUri,
    // Safari records MP4; the others WebM.
    mimeType: blob.type.startsWith('audio/mp4') ? 'audio/mp4' : 'audio/webm',
    byteSize: bytes.length,
    sha256: toHex(await crypto.subtle.digest('SHA-256', bytes)),
  };
}

export const sendFile: SendFile = async (url, uri, headers, signal) => {
  const blob = await fetch(uri).then((r) => (r.ok ? r.blob() : null), () => null);
  if (!blob) return null;
  const response = await fetch(url, { method: 'PUT', headers, body: blob, ...(signal ? { signal } : {}) });
  return { status: response.status, body: await response.text() };
};

/** A browser keeps no files, so there is nothing to look after. */
export const documentFolder = (): string | null => null;
export const audioFilesOlderThan = (_ms: number): { uri: string; name: string }[] => [];

export function deleteRecordingFile(uri: string): void {
  try {
    URL.revokeObjectURL(uri);
  } catch {
    // Nothing to free.
  }
}
