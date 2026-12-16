import { CryptoDigestAlgorithm, digest } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import { RecordingPresets, type RecordingOptions } from 'expo-audio';
import { t } from '../i18n';

// Continuous interview audio on the phone (Android / iOS). The web build has its own version
// (audio-files.web.ts); Metro picks the right one.
//
// A recording starts in a temporary folder the phone may clear at any time,
// so it is moved at once into the app's own "recordings" folder, named by its
// id. Its size and SHA-256 (a fingerprint of the exact bytes) go to the
// server with the interview, so the server can check it got the same file.

/** Speech, not music: one channel, 64 kbit/s AAC (about 30 MB an hour). */
export const RECORDING_OPTIONS: RecordingOptions = {
  ...RecordingPresets.HIGH_QUALITY,
  numberOfChannels: 1,
  bitRate: 64_000,
};

/** The type the server is told (what the options above record). */
export const RECORDING_MIME_TYPE = 'audio/mp4';

function folder(): Directory {
  const dir = new Directory(Paths.document, 'recordings');
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return dir;
}

export function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('');
}

export interface KeptRecording {
  uri: string;
  mimeType: string;
  byteSize: number;
  sha256: string;
}

/** Moves the stopped interview recording into the app's folder and fingerprints it. */
export async function keepRecording(tempUri: string, id: string): Promise<KeptRecording> {
  const source = new File(tempUri);
  const extension = source.extension || '.m4a';
  const target = new File(folder(), `${id}${extension}`);
  await source.move(target);
  const bytes = await target.bytes();
  return {
    uri: target.uri,
    mimeType: RECORDING_MIME_TYPE,
    byteSize: bytes.length,
    sha256: toHex(await digest(CryptoDigestAlgorithm.SHA256, bytes)),
  };
}

/** The bytes of a kept recording (for sending). Throws when the file is gone. */
export async function readRecording(uri: string): Promise<Uint8Array> {
  const file = new File(uri);
  if (!file.exists) throw new Error(t('interview.recordingGone'));
  return file.bytes();
}

/** Deletes an interview audio file that was discarded or safely removed after upload. */
export function deleteRecordingFile(uri: string): void {
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // Already gone: nothing to do.
  }
}
