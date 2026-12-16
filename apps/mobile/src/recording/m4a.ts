import { SAMPLES_PER_FRAME, sampleRateOf, type AacFormat, type AdtsScan, type ByteSource } from './adts';

// Writing a normal .m4a from recorded AAC frames (see adts.ts). The sound is
// copied exactly as it was recorded, never re-encoded, so nothing is lost and
// it takes a second or two for an hour. The index comes first in the file, so
// a browser can start playing, and jump, before it has the whole file.
//
// An .m4a is a set of "boxes": a length, a four-letter name, and the contents
// (which can be more boxes). "mdat" holds the sound; "moov" is the index.

export interface ByteSink {
  write(bytes: Uint8Array): Promise<void>;
}

/** Frames from one recorded file, `from` up to (not including) `to`. */
export interface FrameRange {
  source: ByteSource;
  scan: AdtsScan;
  from: number;
  to: number;
}

const FRAMES_PER_CHUNK = 64;
const COPY_BYTES = 256 * 1024;

const u16 = (n: number) => [(n >>> 8) & 255, n & 255];
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const zeros = (n: number) => new Array<number>(n).fill(0);

function box(name: string, ...contents: (number[] | Uint8Array)[]): Uint8Array {
  const size = contents.reduce((sum, part) => sum + part.length, 8);
  const out = new Uint8Array(size);
  out.set(u32(size), 0);
  out.set([...name].map((c) => c.charCodeAt(0)), 4);
  let at = 8;
  for (const part of contents) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** A long list of 32-bit numbers (one per frame: too many to pass as arguments). */
function numbers(values: ArrayLike<number>): Uint8Array {
  const out = new Uint8Array(values.length * 4);
  const view = new DataView(out.buffer);
  for (let i = 0; i < values.length; i += 1) view.setUint32(i * 4, values[i]!);
  return out;
}

const MATRIX = [...u32(0x10000), ...zeros(12), ...u32(0x10000), ...zeros(12), ...u32(0x40000000)];

/** How a decoder must be set up for this sound (MPEG-4 "elementary stream descriptor"). */
function esds({ objectType, rateIndex, channels }: AacFormat, averageBitRate: number): Uint8Array {
  const setup = u16((objectType << 11) | (rateIndex << 7) | (channels << 3));
  const decoderSpecific = [0x05, setup.length, ...setup];
  const decoder = [0x40, 0x15, 0, 0, 0, ...u32(averageBitRate), ...u32(averageBitRate), ...decoderSpecific];
  const stream = [...u16(1), 0, 0x04, decoder.length, ...decoder, 0x06, 1, 0x02];
  return box('esds', zeros(4), [0x03, stream.length, ...stream]);
}

function index(format: AacFormat, sizes: number[], firstByte: number): Uint8Array {
  const rate = sampleRateOf(format);
  const duration = sizes.length * SAMPLES_PER_FRAME;
  const total = sizes.reduce((sum, size) => sum + size, 0);
  const chunks = Math.ceil(sizes.length / FRAMES_PER_CHUNK);
  const lastChunk = sizes.length - (chunks - 1) * FRAMES_PER_CHUNK;

  const chunkOffsets: number[] = [];
  let at = firstByte;
  sizes.forEach((size, i) => {
    if (i % FRAMES_PER_CHUNK === 0) chunkOffsets.push(at);
    at += size;
  });

  const sampleEntry = box(
    'mp4a',
    zeros(6), u16(1), zeros(8), u16(format.channels), u16(16), zeros(4), u16(rate), u16(0),
    esds(format, Math.round((total * 8 * rate) / duration)),
  );
  const perChunk =
    chunks > 1 && lastChunk !== FRAMES_PER_CHUNK
      ? [...u32(2), ...u32(1), ...u32(FRAMES_PER_CHUNK), ...u32(1), ...u32(chunks), ...u32(lastChunk), ...u32(1)]
      : [...u32(1), ...u32(1), ...u32(chunks > 1 ? FRAMES_PER_CHUNK : lastChunk), ...u32(1)];
  const table = box(
    'stbl',
    box('stsd', zeros(4), u32(1), sampleEntry),
    box('stts', zeros(4), u32(1), u32(sizes.length), u32(SAMPLES_PER_FRAME)),
    box('stsc', zeros(4), perChunk),
    box('stsz', zeros(4), u32(0), u32(sizes.length), numbers(sizes)),
    box('stco', zeros(4), u32(chunks), numbers(chunkOffsets)),
  );
  const media = box(
    'mdia',
    box('mdhd', zeros(4), zeros(8), u32(rate), u32(duration), u16(0x55c4), u16(0)), // 0x55c4: language not set
    box('hdlr', zeros(8), [...'soun'].map((c) => c.charCodeAt(0)), zeros(12), zeros(1)),
    box('minf', box('smhd', zeros(8)), box('dinf', box('dref', zeros(4), u32(1), box('url ', u32(1)))), table),
  );
  const track = box(
    'trak',
    box('tkhd', u32(3), zeros(8), u32(1), zeros(4), u32(duration), zeros(8), u16(0), u16(0), u16(0x0100), u16(0), MATRIX, zeros(8)),
    media,
  );
  const movie = box('mvhd', zeros(4), zeros(8), u32(rate), u32(duration), u32(0x10000), u16(0x0100), zeros(10), MATRIX, zeros(24), u32(2));
  return box('moov', movie, track);
}

/** Writes one .m4a holding these frames, one range after another. Returns its size in bytes. */
export async function writeM4a(format: AacFormat, ranges: FrameRange[], sink: ByteSink): Promise<number> {
  const sizes: number[] = [];
  for (const { scan, from, to } of ranges) for (let i = from; i < to; i += 1) sizes.push(scan.lengths[i]!);
  if (sizes.length === 0) throw new Error('no sound to write');
  const total = sizes.reduce((sum, size) => sum + size, 0);

  const brand = (name: string) => [...name].map((c) => c.charCodeAt(0));
  const type = box('ftyp', brand('M4A '), u32(0x200), brand('M4A '), brand('mp42'), brand('isom'));
  // The index holds file positions, and its own length doesn't depend on them.
  const firstByte = type.length + index(format, sizes, 0).length + 8;
  const start = [type, index(format, sizes, firstByte), new Uint8Array([...u32(total + 8), ...brand('mdat')])];
  for (const part of start) await sink.write(part);

  // The frames without their headers, gathered into larger pieces.
  let out = new Uint8Array(COPY_BYTES);
  let filled = 0;
  const flush = async () => {
    if (filled > 0) await sink.write(out.subarray(0, filled));
    out = new Uint8Array(COPY_BYTES);
    filled = 0;
  };
  for (const { source, scan, from, to } of ranges) {
    let bytes: Uint8Array = new Uint8Array(0);
    let bytesStart = 0;
    for (let i = from; i < to; i += 1) {
      const at = scan.offsets[i]!;
      const length = scan.lengths[i]!;
      if (at < bytesStart || at + length > bytesStart + bytes.length) {
        bytes = await source.read(at, Math.min(COPY_BYTES, source.size - at));
        bytesStart = at;
        if (bytes.length < length) throw new Error('the recording changed while it was being saved');
      }
      if (filled + length > out.length) await flush();
      out.set(bytes.subarray(at - bytesStart, at - bytesStart + length), filled);
      filled += length;
    }
  }
  await flush();
  return firstByte + total;
}
