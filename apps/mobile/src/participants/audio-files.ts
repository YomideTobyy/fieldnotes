import { RecordingPresets, type RecordingOptions } from 'expo-audio';
import { CryptoDigestAlgorithm, digest } from 'expo-crypto';
import { Directory, File, FileMode, Paths, UploadType } from 'expo-file-system';
import type { SendFile } from '../api/client';
import type { AudioFiles } from '../recording/save-recording';

// An interview's sound as files on the phone (Android / iOS). The web build
// has its own version (audio-files.web.ts); Metro picks the right one.
//
// While recording, the phone writes into its documents folder (never the
// cache, which it may clear at any time), in a form that can be read back
// even if the app is cut off (src/recording/adts.ts). On Stop that becomes an
// .m4a in the app's own "recordings" folder. Its size and SHA-256 (a
// fingerprint of the exact bytes) go to the server with the interview, so the
// server can check it got the same file.

/** An upload that has not moved for this long is given up, and tried again later. */
const STALLED_MS = 2 * 60_000;

/** This build's recorder writes files that survive being cut off. */
export const KEEPS_PIECES = true;

/** Speech, not music: one channel, 64 kbit/s AAC (about 30 MB an hour). */
export function recordingOptions(fileName: string): RecordingOptions {
  const preset = RecordingPresets.HIGH_QUALITY;
  return {
    ...preset,
    numberOfChannels: 1,
    bitRate: 64_000,
    extension: '.aac',
    directory: 'document',
    fileName,
    android: { ...preset.android, extension: '.aac', outputFormat: 'aac_adts', audioEncoder: 'aac' },
    ios: { ...preset.ios, extension: '.aac' },
  };
}

function folder(): Directory {
  const dir = new Directory(Paths.document, 'recordings');
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return dir;
}

const toHex = (buffer: ArrayBuffer): string => Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('');

export const audioFiles: AudioFiles = {
  open(uri) {
    const file = new File(uri);
    if (!file.exists) return null;
    const handle = file.open(FileMode.ReadOnly);
    return {
      size: file.size,
      async read(offset, length) {
        handle.offset = offset;
        return handle.readBytes(length);
      },
      close: () => handle.close(),
    };
  },
  create(name) {
    const file = new File(folder(), name);
    if (file.exists) file.delete();
    file.create();
    const handle = file.open(FileMode.WriteOnly);
    return { uri: file.uri, sink: { write: (bytes) => handle.writeBytes(bytes) }, close: () => handle.close() };
  },
  async fingerprint(uri) {
    const bytes = await new File(uri).bytes();
    return { byteSize: bytes.length, sha256: toHex(await digest(CryptoDigestAlgorithm.SHA256, bytes)) };
  },
  remove: deleteRecordingFile,
};

/** Only the web build keeps what its recorder gives it; here saveRecording does the work. */
export async function keepRecording(_tempUri: string): Promise<{ uri: string; mimeType: string; byteSize: number; sha256: string }> {
  throw new Error('not used on a phone');
}

/** Sends a recording straight from its file: it is never in the phone's memory as a whole. */
export const sendFile: SendFile = async (url, uri, headers, signal) => {
  const file = new File(uri);
  if (!file.exists) return null;
  // Given up when nothing moves for a while, or when asked to (signing out).
  const stop = new AbortController();
  let moved = Date.now();
  const timer = setInterval(() => {
    if (signal?.aborted || Date.now() - moved > STALLED_MS) stop.abort();
  }, 1000);
  try {
    const { status, body } = await file.upload(url, {
      httpMethod: 'PUT',
      uploadType: UploadType.BINARY_CONTENT,
      headers,
      signal: stop.signal,
      onProgress: () => void (moved = Date.now()),
    });
    return { status, body };
  } finally {
    clearInterval(timer);
  }
};

/** Where the app's files are. (An iPhone can move this folder when the app is updated.) */
export const documentFolder = (): string | null => Paths.document.uri;

/** The sound files on the phone that were last written more than `ms` ago. */
export function audioFilesOlderThan(ms: number): { uri: string; name: string }[] {
  const found: { uri: string; name: string }[] = [];
  for (const name of ['Audio', 'recordings']) {
    const dir = new Directory(Paths.document, name);
    if (!dir.exists) continue;
    for (const file of dir.list()) {
      if (file instanceof File && file.modificationTime !== null && Date.now() - file.modificationTime > ms) found.push({ uri: file.uri, name: file.name });
    }
  }
  return found;
}

/** Deletes an audio file that was discarded, replaced, or safely uploaded long ago. */
export function deleteRecordingFile(uri: string): void {
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // Already gone: nothing to do.
  }
}
