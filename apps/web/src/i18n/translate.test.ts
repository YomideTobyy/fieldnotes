import { LANGUAGE_CODES, translationProblems, type MessageFile } from '@fieldnotes/shared';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import en from './en.json';
import { english, makeT } from './translate';

const folder = join(process.cwd(), 'src/i18n');

describe('translation files', () => {
  it('there is one file per language, and each fits the English one', () => {
    const files = readdirSync(folder).filter((name) => name.endsWith('.json'));
    expect(files.sort()).toEqual(LANGUAGE_CODES.map((code) => `${code}.json`).sort());
    for (const name of files) {
      const file = JSON.parse(readFileSync(join(folder, name), 'utf8')) as MessageFile;
      expect({ name, problems: translationProblems(file, en).problems }).toEqual({ name, problems: [] });
    }
  });

  it('every message is used', () => {
    const source = sources().map((file) => readFileSync(file, 'utf8')).join('\n');
    const unused = Object.entries(en).flatMap(([section, entries]) =>
      Object.keys(entries)
        .map((key) => `${section}.${key.replace(/_(one|other)$/, '')}`)
        .filter((key) => !source.includes(`'${key}'`)),
    );
    expect(unused).toEqual([]);
  });

  it('no interface text is written in the components themselves', () => {
    const found = sources()
      .filter((file) => file.endsWith('.tsx'))
      .flatMap((file) => writtenText(file).map((text) => `${file.slice(process.cwd().length + 1)}: ${text}`));
    expect(found).toEqual([]);
  });
});

describe('t', () => {
  it('fills in values, picks plurals and shows dates the person’s way', () => {
    expect(english('home.welcomeName', { name: 'Ama' })).toBe('Welcome, Ama');
    expect(english('account.signedOutCountOtherDevices', { count: 1 })).toBe('Signed out of 1 other device.');
    expect(english('account.signedOutCountOtherDevices', { count: 2 })).toBe('Signed out of 2 other devices.');
    expect(english.when('2026-12-16T22:30:00Z')).toBe('16 Dec 2026, 22:30');
    const t = makeT({ language: 'en', timeZone: 'Africa/Johannesburg', dateFormat: 'iso' });
    expect(t.when('2026-12-16T22:30:00Z')).toBe('2026-12-17, 00:30');
    expect(t.day('2026-12-16')).toBe('2026-12-16');
    expect(t.when(null)).toBe('-');
  });
});

function sources(): string[] {
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
  return walk(join(process.cwd(), 'src')).filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file));
}

/** Words between tags, and in attributes people read or hear, that don't come from t(...). */
function writtenText(file: string): string[] {
  const read = new Set(['aria-label', 'title', 'placeholder', 'alt', 'label', 'busyLabel', 'confirmText']);
  const words = /(?<![&\p{L}])\p{L}{2}/u;
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxText(node) && words.test(node.text)) found.push(node.text.trim());
    if (ts.isJsxAttribute(node) && read.has(node.name.getText()) && node.initializer && ts.isStringLiteral(node.initializer)) {
      if (words.test(node.initializer.text)) found.push(node.initializer.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX));
  return found;
}
