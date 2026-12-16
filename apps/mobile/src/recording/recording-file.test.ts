import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { framesToMs, scanAdts } from './adts';
import { planFiles } from './join';
import { writeM4a } from './m4a';
import { memorySink, memorySource } from './memory-files';

// Real AAC sound (3 seconds of a tone, made by Edge's encoder), in the form
// the phone records. e2e/recording-file.spec.ts plays the result in a browser.
const tone = (name: string) => new Uint8Array(readFileSync(join(import.meta.dirname, 'fixtures', `${name}.aac`)));
const low = tone('tone-440');
const high = tone('tone-880');
const join2 = (...parts: Uint8Array[]) => new Uint8Array(Buffer.concat(parts));

/** The boxes of an .m4a, by path ("moov/trak/mdia"). */
function boxes(file: Uint8Array): Map<string, Uint8Array> {
  const inside = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'dinf']);
  const found = new Map<string, Uint8Array>();
  const walk = (bytes: Uint8Array, path: string) => {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    for (let at = 0; at < bytes.length; ) {
      const size = view.getUint32(at);
      expect(size).toBeGreaterThanOrEqual(8);
      const name = Buffer.from(bytes.subarray(at + 4, at + 8)).toString('latin1');
      const content = bytes.subarray(at + 8, at + size);
      found.set(path + name, content);
      if (inside.has(name)) walk(content, `${path}${name}/`);
      at += size;
    }
  };
  walk(file, '');
  return found;
}
const u32 = (bytes: Uint8Array, at: number) => new DataView(bytes.buffer, bytes.byteOffset).getUint32(at);

describe('reading what the phone recorded', () => {
  it('finds every frame: one channel at 44.1 kHz, about 3 seconds', async () => {
    const scan = (await scanAdts(memorySource(low)))!;
    expect(scan.format).toEqual({ objectType: 2, rateIndex: 4, channels: 1 });
    expect(framesToMs(scan.lengths.length, scan.format)).toBeGreaterThan(2900);
    expect(framesToMs(scan.lengths.length, scan.format)).toBeLessThan(3200);
    expect(scan.lengths.reduce((sum, n) => sum + n + 7, 0)).toBe(low.length);
  });

  it('cut off anywhere (the app was killed while writing): everything before the last whole frame is kept', async () => {
    const whole = (await scanAdts(memorySource(low)))!;
    const lastStart = whole.offsets.at(-1)! - 7;
    for (const cut of [lastStart + 1, lastStart + 6, lastStart + 7, low.length - 1]) {
      const scan = (await scanAdts(memorySource(low.slice(0, cut))))!;
      expect(scan.lengths).toEqual(whole.lengths.slice(0, -1));
    }
    // Half-way: half of it.
    const half = (await scanAdts(memorySource(low.slice(0, low.length / 2))))!;
    expect(half.lengths.length / whole.lengths.length).toBeCloseTo(0.5, 1);
  });

  it('nothing recorded yet, or only rubbish: no sound', async () => {
    expect(await scanAdts(memorySource(new Uint8Array(0)))).toBeNull();
    expect(await scanAdts(memorySource(low.slice(0, 20)))).toBeNull();
    expect(await scanAdts(memorySource(new Uint8Array(5000)))).toBeNull();
    expect(await scanAdts(memorySource(new Uint8Array(5000).fill(0xff)))).toBeNull();
  });

  it('damage in the middle or an empty tail (a power cut): the sound around it is kept', async () => {
    const whole = (await scanAdts(memorySource(low)))!;
    const damaged = join2(low.slice(0, 10_000), new Uint8Array(3000), low.slice(13_000), new Uint8Array(300_000));
    const scan = (await scanAdts(memorySource(damaged)))!;
    expect(scan.lengths.length).toBeGreaterThan(whole.lengths.length * 0.85);
    expect(scan.lengths.length).toBeLessThan(whole.lengths.length);
  });

  it('a file longer than one read is followed across the reads', async () => {
    const long = join2(...Array.from({ length: 40 }, () => low));
    const whole = (await scanAdts(memorySource(low)))!;
    const scan = (await scanAdts(memorySource(long)))!;
    expect(scan.lengths.length).toBe(whole.lengths.length * 40);
    expect(scan.offsets.at(-1)).toBe(long.length - whole.lengths.at(-1)!);
  });
});

describe('making the .m4a', () => {
  async function build(...pieces: Uint8Array[]) {
    const read = await Promise.all(pieces.map(async (bytes) => ({ source: memorySource(bytes), scan: (await scanAdts(memorySource(bytes)))! })));
    const files = planFiles(read);
    expect(files).toHaveLength(1);
    const sink = memorySink();
    const size = await writeM4a(files[0]!.format, files[0]!.ranges, sink);
    expect(sink.bytes().length).toBe(size);
    return { file: sink.bytes(), plan: files[0]!, read };
  }

  it('two pieces become one file holding exactly the recorded sound, with a right index', async () => {
    const { file, plan, read } = await build(low, high);
    const found = boxes(file);
    expect([...found.keys()].filter((name) => !name.includes('/'))).toEqual(['ftyp', 'moov', 'mdat']); // index first

    // The sound: every frame's bytes, in order, without the headers.
    const sound = join2(
      ...[low, high].flatMap((bytes, n) => read[n]!.scan.offsets.map((at, i) => bytes.subarray(at, at + read[n]!.scan.lengths[i]!))),
    );
    expect(Buffer.compare(found.get('mdat')!, sound)).toBe(0);

    const frames = read[0]!.scan.lengths.length + read[1]!.scan.lengths.length;
    const sizes = found.get('moov/trak/mdia/minf/stbl/stsz')!;
    expect(u32(sizes, 8)).toBe(frames);
    const header = found.get('moov/trak/mdia/mdhd')!;
    expect([u32(header, 12), u32(header, 16)]).toEqual([44_100, frames * 1024]);
    expect(plan).toMatchObject({ startMs: 0, durationMs: framesToMs(frames, plan.format) });

    // Each chunk of the index points at the right frame.
    const chunks = found.get('moov/trak/mdia/minf/stbl/stco')!;
    const firstSound = file.length - sound.length;
    let at = 0;
    for (let i = 0; i < frames; i += 1) {
      if (i % 64 === 0) expect(u32(chunks, 8 + (i / 64) * 4)).toBe(firstSound + at);
      at += u32(sizes, 12 + i * 4);
    }
    expect(u32(chunks, 4)).toBe(Math.ceil(frames / 64));
  });

  it('a very long interview becomes several files, each starting where the one before ended', async () => {
    const source = memorySource(low);
    const scan = (await scanAdts(source))!;
    const pieces = [{ source, scan }, { source, scan }, { source, scan }];
    const files = planFiles(pieces, 4000);
    expect(files).toHaveLength(3);
    const total = files.reduce((sum, file) => sum + file.ranges.reduce((n, r) => n + r.to - r.from, 0), 0);
    expect(total).toBe(scan.lengths.length * 3);
    expect(files.map((f) => f.startMs)).toEqual([0, files[0]!.durationMs, files[0]!.durationMs + files[1]!.durationMs]);
    expect(files.slice(0, 2).every((f) => f.durationMs <= 4000 && f.durationMs > 3950)).toBe(true);
  });

  it('an hour takes seconds, not minutes', async () => {
    const hour = join2(...Array.from({ length: 1200 }, () => low));
    const source = memorySource(hour);
    const begun = performance.now();
    const scan = (await scanAdts(source))!;
    const [file] = planFiles([{ source, scan }]);
    await writeM4a(file!.format, file!.ranges, memorySink());
    expect(framesToMs(scan.lengths.length, scan.format)).toBeGreaterThan(58 * 60_000);
    expect(performance.now() - begun).toBeLessThan(10_000);
  });
});
