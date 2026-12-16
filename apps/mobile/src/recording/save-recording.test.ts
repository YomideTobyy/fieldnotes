import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { nodeSqlite } from '../db/node-sqlite';
import { migrate, type SqlDb } from '../db/sql';
import type { LocalFormVersion } from '../forms/form-store';
import { addRecording, captureStarted, getRecordedInterview, listPieces, listRecordings, startRecordedInterview } from '../participants/recorded-interview-store';
import { memorySink, memorySource } from './memory-files';
import { saveRecording, type AudioFiles } from './save-recording';
import { minutesLeft, warnings } from './warnings';

const tone = new Uint8Array(readFileSync(join(import.meta.dirname, 'fixtures', 'tone-440.aac')));

/** The phone's files, in memory. */
function disk(options: { full?: boolean } = {}) {
  const files = new Map<string, Uint8Array>();
  let open = 0;
  const audio: AudioFiles = {
    open: (uri) => {
      const bytes = files.get(uri);
      if (!bytes) return null;
      open += 1;
      return { ...memorySource(bytes), close: () => void (open -= 1) };
    },
    create: (name) => {
      const uri = `file:///recordings/${name}`;
      const sink = memorySink();
      files.set(uri, new Uint8Array());
      open += 1;
      return {
        uri,
        sink: { write: async (bytes) => { if (options.full) throw new Error('No space left'); await sink.write(bytes); } },
        close: () => { files.set(uri, sink.bytes()); open -= 1; },
      };
    },
    fingerprint: async (uri) => ({ byteSize: files.get(uri)!.length, sha256: createHash('sha256').update(files.get(uri)!).digest('hex') }),
    remove: (uri) => void files.delete(uri),
  };
  return { files, audio, options, openFiles: () => open };
}

async function interview(db: SqlDb) {
  const guide = { versionId: randomUUID(), title: 'Guide', definition: { questions: [{ id: 'a', type: 'long_text', label: 'A', required: false }] } } as unknown as LocalFormVersion;
  return startRecordedInterview(db, { userId: randomUUID(), participantId: randomUUID(), guide, newId: randomUUID });
}

async function setup() {
  const db = nodeSqlite();
  await migrate(db);
  const { id } = await interview(db);
  const phone = disk();
  const piece = async (number: number, bytes: Uint8Array) => {
    const uri = `file:///Audio/interview-${id}-${number}.aac`;
    await captureStarted(db, id, { number, uri });
    phone.files.set(uri, bytes);
    return uri;
  };
  const save = () => saveRecording(db, id, phone.audio, randomUUID);
  return { db, id, phone, piece, save };
}

describe('saving an interview recording', () => {
  it('makes one .m4a, with its size and fingerprint, and keeps the pieces for now', async () => {
    const { db, id, phone, piece, save } = await setup();
    const raw = await piece(1, tone);
    const ms = await save();
    expect(ms).toBeGreaterThan(2_900);
    const [only, ...more] = await listRecordings(db, id);
    expect(more).toEqual([]);
    const bytes = phone.files.get(only!.uri)!;
    expect(only).toMatchObject({ entryKey: 'q-a', mimeType: 'audio/mp4', startMs: 0, durationMs: ms, byteSize: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), status: 'pending' });
    expect((await getRecordedInterview(db, id))?.capture).toBe('idle');
    expect(phone.files.has(raw)).toBe(true);
    expect(phone.openFiles()).toBe(0);
  });

  it('stopped and started again: still one file, twice as long; the first one is replaced', async () => {
    const { db, id, phone, piece, save } = await setup();
    await piece(1, tone);
    const once = await save();
    const before = (await listRecordings(db, id))[0]!;
    await piece(2, tone);
    const twice = await save();
    expect(Math.abs(twice - 2 * once)).toBeLessThanOrEqual(1);
    const now = await listRecordings(db, id);
    expect(now).toHaveLength(1);
    expect(now[0]!.id).not.toBe(before.id);
    expect(phone.files.has(before.uri)).toBe(false);
  });

  it('the app was killed while recording: everything up to the last moment is recovered', async () => {
    const { db, id, piece, save } = await setup();
    await piece(1, tone);
    const whole = await save();
    await piece(2, tone.slice(0, Math.floor(tone.length / 2) + 3)); // cut off in the middle of a frame
    expect((await getRecordedInterview(db, id))?.capture).toBe('recording');
    const recovered = await save();
    expect(recovered / whole).toBeGreaterThan(1.4);
    expect(recovered / whole).toBeLessThan(1.6);
    expect((await getRecordedInterview(db, id))?.capture).toBe('idle');
  });

  it("a piece that can't be read any more: the earlier recording stays, and the new sound comes after it", async () => {
    for (const ruin of ['gone', 'damaged'] as const) {
      const { db, id, phone, piece, save } = await setup();
      const raw = await piece(1, tone);
      const once = await save();
      const [earlier] = await listRecordings(db, id);
      if (ruin === 'gone') phone.files.delete(raw);
      else phone.files.set(raw, new Uint8Array(50_000));
      await piece(2, tone);
      expect(Math.abs((await save()) - 2 * once)).toBeLessThanOrEqual(1);
      await piece(3, tone);
      expect(Math.abs((await save()) - 3 * once)).toBeLessThanOrEqual(2);
      const now = await listRecordings(db, id);
      expect(now.map((r) => r.startMs)).toEqual([0, once, expect.any(Number)]);
      expect(now[0]!.id).toBe(earlier!.id);
      expect(now.every((r) => phone.files.has(r.uri))).toBe(true);
    }
  });

  it('no space left: says so, removes the half-written file and keeps every piece for another try', async () => {
    const { db, id, phone, piece, save } = await setup();
    const raw = await piece(1, tone);
    phone.options.full = true;
    await expect(save()).rejects.toThrow('No space left');
    expect([...phone.files.keys()]).toEqual([raw]);
    expect(await listRecordings(db, id)).toEqual([]);
    expect((await getRecordedInterview(db, id))?.capture).toBe('recording');
    expect(phone.openFiles()).toBe(0);
    phone.options.full = false;
    expect(await save()).toBeGreaterThan(2_900);
  });

  it('cut off before any sound: nothing recorded, and the interview can go on', async () => {
    const { db, id, phone, piece, save } = await setup();
    const raw = await piece(1, new Uint8Array(3));
    expect(await save()).toBe(0);
    expect(await listRecordings(db, id)).toEqual([]);
    expect((await getRecordedInterview(db, id))?.capture).toBe('idle');
    expect(phone.files.has(raw)).toBe(false);
    // A large file that can't be read is never thrown away (it may be someone's hour).
    const strange = await piece(2, new Uint8Array(50_000));
    expect(await save()).toBe(0);
    expect(phone.files.has(strange)).toBe(true);
    expect(await listPieces(db, id)).toEqual([{ number: 2, uri: strange, saved: false }]);
  });

  it('a recording made by an older version of the app stays as it is, first', async () => {
    const { db, id, phone, piece, save } = await setup();
    phone.files.set('file:///old.m4a', new Uint8Array([1]));
    const old = await addRecording(db, { id: randomUUID(), interviewId: id, entryKey: 'q-a', uri: 'file:///old.m4a', mimeType: 'audio/mp4', durationMs: 20_000, byteSize: 1, sha256: 'a'.repeat(64), startMs: null });
    await piece(1, tone);
    const ms = await save();
    const [first, second] = await listRecordings(db, id);
    expect(old).toMatchObject(first!);
    expect(second).toMatchObject({ startMs: 20_000, durationMs: ms - 20_000 });
    expect(phone.files.has('file:///old.m4a')).toBe(true);
  });
});

describe('storage and battery warnings', () => {
  const fine = { freeBytes: 20_000_000_000, battery: 0.8, charging: false };

  it('none when there is plenty, or the phone does not say', () => {
    expect(warnings(fine, 0)).toEqual([]);
    expect(warnings({ freeBytes: null, battery: null, charging: false }, 0)).toEqual([]);
  });

  it('storage: counts the space for saving too, and shrinks as the recording grows', () => {
    // 1 GB: about 14 hours. 100 MB: about three quarters of an hour.
    expect(minutesLeft(1_000_000_000, 0)).toBeGreaterThan(800);
    expect(minutesLeft(100_000_000, 0)).toBe(46);
    expect(minutesLeft(100_000_000, 60 * 60_000)).toBeLessThan(20);
    expect(warnings({ ...fine, freeBytes: 100_000_000 }, 0)).toEqual([{ what: 'storage', critical: false, value: 46 }]);
    expect(warnings({ ...fine, freeBytes: 60_000_000 }, 0)).toEqual([{ what: 'storage', critical: true, value: 9 }]);
    expect(minutesLeft(0, 0)).toBe(0);
  });

  it('battery: at 20%, and urgently at 10%, unless it is charging', () => {
    expect(warnings({ ...fine, battery: 0.21 }, 0)).toEqual([]);
    expect(warnings({ ...fine, battery: 0.2 }, 0)).toEqual([{ what: 'battery', critical: false, value: 20 }]);
    expect(warnings({ ...fine, battery: 0.08 }, 0)).toEqual([{ what: 'battery', critical: true, value: 8 }]);
    expect(warnings({ ...fine, battery: 0.08, charging: true }, 0)).toEqual([]);
  });
});
