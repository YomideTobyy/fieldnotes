import { LANGUAGE_CODES, translationProblems, type MessageFile } from '@fieldnotes/shared';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import en from './en.json';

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

  it('no interface text is written in the screens themselves', () => {
    const found = sources()
      .filter((file) => file.endsWith('.tsx'))
      .flatMap((file) => writtenText(file).map((text) => `${file.slice(process.cwd().length + 1)}: ${text}`));
    expect(found).toEqual([]);
  });
});

function sources(): string[] {
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
  return ['app', 'src'].flatMap((dir) => walk(join(process.cwd(), dir))).filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file));
}

/** Words between tags, and in properties people read or hear, that don't come from t(...). */
function writtenText(file: string): string[] {
  const read = new Set(['accessibilityLabel', 'accessibilityHint', 'placeholder', 'label', 'title', 'hint', 'text']);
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
