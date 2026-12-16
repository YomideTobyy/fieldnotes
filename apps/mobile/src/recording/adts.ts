// Reading the file the phone records into: AAC sound in "ADTS" form.
//
// Why this form: a normal .m4a keeps its index in one place, written when the
// recording stops, so if the app or phone dies before that, nothing in it can
// be played. An ADTS file is a plain row of small "frames" (about 23
// thousandths of a second each), and every frame says by itself what it is and
// how long it is. Cut it anywhere and everything before the cut still plays.
//
// It has no index though, so players can't jump around in it well. When the
// recording stops (or is recovered), m4a.ts makes a normal .m4a of it.

/** Reading part of a file; on the phone expo-file-system, in tests Node. */
export interface ByteSource {
  size: number;
  /** Fewer bytes than asked only at the end of the file. */
  read(offset: number, length: number): Promise<Uint8Array>;
}

export interface AacFormat {
  /** 2 = AAC-LC, what phones record. */
  objectType: number;
  /** The place of the sample rate in SAMPLE_RATES. */
  rateIndex: number;
  channels: number;
}

export const SAMPLE_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
/** Every AAC frame holds this many samples per channel. */
export const SAMPLES_PER_FRAME = 1024;

/** One recorded file, read through: where each frame's sound is. */
export interface AdtsScan {
  format: AacFormat;
  /** Each frame's place in the file (without its header) and its length. */
  offsets: number[];
  lengths: number[];
}

export const sampleRateOf = (format: AacFormat): number => SAMPLE_RATES[format.rateIndex]!;
export const framesToMs = (frames: number, format: AacFormat): number => Math.round((frames * SAMPLES_PER_FRAME * 1000) / sampleRateOf(format));
export const sameFormat = (a: AacFormat, b: AacFormat): boolean =>
  a.objectType === b.objectType && a.rateIndex === b.rateIndex && a.channels === b.channels;

interface Header extends AacFormat {
  headerLength: number;
  /** The whole frame: header and sound. */
  frameLength: number;
}

/** A frame header at `at`, or null if the bytes there are not one. */
function headerAt(bytes: Uint8Array, at: number): Header | null {
  if (at + 7 > bytes.length) return null;
  const [b0, b1, b2, b3, b4, b5, b6] = [bytes[at]!, bytes[at + 1]!, bytes[at + 2]!, bytes[at + 3]!, bytes[at + 4]!, bytes[at + 5]!, bytes[at + 6]!];
  // Twelve 1-bits, then "layer" 0.
  if (b0 !== 0xff || (b1 & 0xf6) !== 0xf0) return null;
  const headerLength = (b1 & 1) === 1 ? 7 : 9; // 9: with a checksum
  const rateIndex = (b2 >> 2) & 0x0f;
  const channels = ((b2 & 1) << 2) | (b3 >> 6);
  const frameLength = ((b3 & 3) << 11) | (b4 << 3) | (b5 >> 5);
  if (rateIndex >= SAMPLE_RATES.length || channels === 0 || frameLength <= headerLength) return null;
  if ((b6 & 3) !== 0) return null; // several blocks in one frame: phones never do this
  return { objectType: (b2 >> 6) + 1, rateIndex, channels, headerLength, frameLength };
}

const CHUNK = 256 * 1024;
/** The longest a frame can be (its length has 13 bits). */
const MAX_FRAME = 8191;

/**
 * Finds every whole frame in a recorded file. A frame cut off at the end (the
 * phone died while writing it) is left out. Damaged bytes in the middle are
 * skipped until the frames go on. Null when there is no sound in it at all.
 */
export async function scanAdts(source: ByteSource): Promise<AdtsScan | null> {
  let format: AacFormat | null = null;
  const offsets: number[] = [];
  const lengths: number[] = [];

  // `bytes` holds the file from `start`; refilled so a frame and the next header always fit.
  let bytes: Uint8Array = new Uint8Array(0);
  let start = 0;
  const isRead = (position: number) => position + Math.min(MAX_FRAME + 9, source.size - position) <= start + bytes.length;

  let position = 0;
  let inStep = false; // the last thing read was a good frame that ends here
  while (position + 7 <= source.size) {
    if (!isRead(position)) {
      bytes = await source.read(position, Math.min(CHUNK, source.size - position));
      start = position;
      if (bytes.length < 7) break;
    }
    const header = headerAt(bytes, position - start);
    const end = header ? position + header.frameLength : 0;
    let good = header !== null && end <= source.size && (!format || sameFormat(header, format));
    if (good && !inStep && end + 7 <= source.size) {
      // Looking for where the sound goes on: two bytes can look like a header
      // by chance, so the next frame must be there too.
      const next = headerAt(bytes, end - start);
      good = next !== null && sameFormat(next, header!);
    }
    if (good) {
      format ??= { objectType: header!.objectType, rateIndex: header!.rateIndex, channels: header!.channels };
      offsets.push(position + header!.headerLength);
      lengths.push(header!.frameLength - header!.headerLength);
      position = end;
      inStep = true;
    } else {
      position += 1;
      inStep = false;
    }
  }
  return format ? { format, offsets, lengths } : null;
}
