import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { scanAdts } from '../src/recording/adts';
import { planFiles } from '../src/recording/join';
import { writeM4a } from '../src/recording/m4a';
import { memorySink, memorySource } from '../src/recording/memory-files';

// The .m4a the app makes, played by a real browser: a first piece (a low tone)
// cut off in the middle of a write, as when the app is killed, joined with a
// second piece (a high tone) recorded after it was opened again.

test('a recovered recording plays from start to end, and jumps to the right place', async ({ page }) => {
  const tone = (name: string) => new Uint8Array(readFileSync(join(__dirname, '../src/recording/fixtures', `${name}.aac`)));
  const low = tone('tone-440');
  const pieces = [low.slice(0, Math.floor(low.length * 0.7)), tone('tone-880')];
  const read = await Promise.all(pieces.map(async (bytes) => ({ source: memorySource(bytes), scan: (await scanAdts(memorySource(bytes)))! })));
  const [file] = planFiles(read);
  const sink = memorySink();
  await writeM4a(file!.format, file!.ranges, sink);
  const boundary = ((file!.ranges[0]!.to - file!.ranges[0]!.from) * 1024) / 44_100;

  const heard = await page.evaluate(
    async ({ base64, boundary }) => {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const sound = await new OfflineAudioContext(1, 1, 44_100).decodeAudioData(bytes.buffer.slice(0));
      const samples = sound.getChannelData(0);
      /** The pitch around a moment, from how often the wave crosses zero. */
      const pitch = (second: number) => {
        const from = Math.floor((second - 0.1) * 44_100);
        let crossings = 0;
        for (let i = from; i < from + 8820; i += 1) if (samples[i]! < 0 !== samples[i + 1]! < 0) crossings += 1;
        return crossings / 2 / 0.2;
      };
      /** The longest silence near the join, in milliseconds. */
      let quiet = 0;
      let longest = 0;
      for (let i = Math.floor((boundary - 0.3) * 44_100); i < (boundary + 0.3) * 44_100; i += 1) {
        quiet = Math.abs(samples[i]!) < 0.01 ? quiet + 1 : 0;
        longest = Math.max(longest, quiet);
      }
      // And as a page plays it: its length, and jumping.
      const audio = new Audio(URL.createObjectURL(new Blob([bytes], { type: 'audio/mp4' })));
      audio.muted = true;
      await new Promise((resolve, reject) => {
        audio.onloadedmetadata = resolve;
        audio.onerror = () => reject(new Error(audio.error?.message ?? 'cannot play'));
      });
      audio.currentTime = boundary + 1;
      await new Promise((resolve) => (audio.onseeked = resolve));
      await audio.play();
      return { decoded: sound.duration, length: audio.duration, at: audio.currentTime, before: pitch(boundary - 0.5), after: pitch(boundary + 1), gapMs: (longest / 44_100) * 1000 };
    },
    { base64: Buffer.from(sink.bytes()).toString('base64'), boundary },
  );
  expect(Math.abs(heard.length - file!.durationMs / 1000)).toBeLessThan(0.05);
  expect(Math.abs(heard.decoded - heard.length)).toBeLessThan(0.1);
  expect(heard.at).toBeGreaterThanOrEqual(boundary + 0.99);
  expect(Math.round(heard.before / 20) * 20).toBe(440);
  expect(Math.round(heard.after / 20) * 20).toBe(880);
  expect(heard.gapMs).toBeLessThan(100); // the join can't be heard as a pause
});
