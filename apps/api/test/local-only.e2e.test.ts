import { describe, expect, it } from 'vitest';
import { isLocalDatabase } from '../src/scripts/local-only.js';

// pnpm seed:dev writes a test account with a known password, so it must only
// ever touch a database on this computer.
describe('seed:dev only runs against a local database', () => {
  it('accepts this computer', () => {
    for (const url of [
      'postgresql://fieldnotes:x@127.0.0.1:5433/fieldnotes',
      'postgres://u:p@localhost/fieldnotes',
      'postgresql://u:p@[::1]:5432/db',
    ]) {
      expect(isLocalDatabase(url), url).toBe(true);
    }
  });

  it('refuses everything else', () => {
    for (const url of [
      undefined,
      '',
      'postgresql://u:p@192.168.1.20:5432/db',
      'postgresql://u:p@db.example.org/db',
      'postgresql://u:p@localhost.example.org/db',
      'postgresql://u:p@127.0.0.2/db',
      'mysql://u:p@localhost/db',
      'not a url',
    ]) {
      expect(isLocalDatabase(url), String(url)).toBe(false);
    }
  });
});
