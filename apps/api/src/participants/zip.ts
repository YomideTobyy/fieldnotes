import { once } from 'node:events';
import { createReadStream } from 'node:fs';
import type { Writable } from 'node:stream';
import { crc32 } from 'node:zlib';

// A minimal ZIP writer: files are "stored" (not compressed: audio is already
// compressed), streamed from disk one after another, so memory use stays
// small whatever their size. Each file's CRC-32 checksum is worked out first
// (one extra read) so the headers are complete: every unzip tool, Windows'
// own included, can open it. Under 4 GB in all (no ZIP64), plenty for one
// interview's recordings.

export interface ZipFile {
  /** The name inside the zip (plain: letters, digits, ".", "_", "-"). */
  name: string;
  /** Where it is on disk. */
  path: string;
}

const LIMIT = 0xffffffff;

async function checksum(path: string): Promise<{ crc: number; size: number }> {
  let crc = 0;
  let size = 0;
  for await (const chunk of createReadStream(path)) {
    crc = crc32(chunk as Buffer, crc);
    size += (chunk as Buffer).length;
  }
  return { crc, size };
}

/** The date and time as ZIP stores them (MS-DOS format, local fields of the given date). */
function dosDateTime(at: Date): { time: number; date: number } {
  return {
    time: (at.getHours() << 11) | (at.getMinutes() << 5) | Math.floor(at.getSeconds() / 2),
    date: ((Math.max(at.getFullYear(), 1980) - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate(),
  };
}

export async function writeZip(files: ZipFile[], out: Writable, now = new Date()): Promise<void> {
  const write = async (data: Buffer) => {
    if (!out.write(data)) await once(out, 'drain');
  };
  const { time, date } = dosDateTime(now);
  const central: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const name = Buffer.from(file.name, 'utf8');
    const { crc, size } = await checksum(file.path);
    if (offset + 30 + name.length + size > LIMIT) throw new Error('Too large for a zip file.');

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); // local file header
    local.writeUInt16LE(20, 4); // version needed: 2.0
    local.writeUInt16LE(0x0800, 6); // names are UTF-8
    local.writeUInt16LE(0, 8); // stored
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(size, 18); // compressed size
    local.writeUInt32LE(size, 22); // uncompressed size
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28); // no extra field
    await write(Buffer.concat([local, name]));

    let streamed = 0;
    for await (const chunk of createReadStream(file.path, size > 0 ? { start: 0, end: size - 1 } : {})) {
      streamed += (chunk as Buffer).length;
      await write(chunk as Buffer);
    }
    if (streamed !== size) throw new Error(`${file.name} changed while being zipped.`);

    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0); // central directory header
    entry.writeUInt16LE(20, 4); // made by: 2.0
    entry.writeUInt16LE(20, 6); // needed: 2.0
    entry.writeUInt16LE(0x0800, 8);
    entry.writeUInt16LE(0, 10);
    entry.writeUInt16LE(time, 12);
    entry.writeUInt16LE(date, 14);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(size, 20);
    entry.writeUInt32LE(size, 24);
    entry.writeUInt16LE(name.length, 28);
    // 30: extra length, 32: comment length, 34: disk, 36: internal attributes, 38: external attributes: all 0.
    entry.writeUInt32LE(offset, 42);
    central.push(Buffer.concat([entry, name]));
    offset += 30 + name.length + size;
  }

  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); // end of central directory
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  await write(Buffer.concat([directory, end]));
  out.end();
}
