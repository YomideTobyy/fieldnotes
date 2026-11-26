import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterAll, describe, expect, it } from 'vitest';
import { writeZip } from '../src/participants/zip.js';
import { readZip } from './read-zip.js';

async function zipToBuffer(files: { name: string; path: string }[]): Promise<Buffer> {
  const out = new PassThrough();
  const chunks: Buffer[] = [];
  out.on('data', (c: Buffer) => chunks.push(c));
  await writeZip(files, out, new Date(2026, 10, 26, 9, 30, 12));
  return Buffer.concat(chunks);
}

describe('writeZip', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fieldnotes-zip-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('stores each file whole, under its name, with matching checksums', async () => {
    const big = Buffer.alloc(300_000, 7); // larger than one read chunk
    writeFileSync(join(dir, 'a'), 'first recording');
    writeFileSync(join(dir, 'b'), big);
    writeFileSync(join(dir, 'c'), '');
    const zip = await zipToBuffer([
      { name: 'DW-001_2026-11-26_interview-1_Q1_take-1.m4a', path: join(dir, 'a') },
      { name: 'DW-001_2026-11-26_interview-1_Q1-followup-1_take-1.m4a', path: join(dir, 'b') },
      { name: 'empty.m4a', path: join(dir, 'c') },
    ]);
    const files = readZip(zip);
    expect(files.map((f) => f.name)).toEqual([
      'DW-001_2026-11-26_interview-1_Q1_take-1.m4a',
      'DW-001_2026-11-26_interview-1_Q1-followup-1_take-1.m4a',
      'empty.m4a',
    ]);
    expect(files[0]!.data.toString()).toBe('first recording');
    expect(Buffer.compare(files[1]!.data, big)).toBe(0);
    expect(files[2]!.data.length).toBe(0);
  });

  it('an empty zip is still a valid zip', async () => {
    expect(readZip(await zipToBuffer([]))).toEqual([]);
  });
});
