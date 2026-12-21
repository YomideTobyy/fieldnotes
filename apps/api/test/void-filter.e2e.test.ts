import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// Phase 11b: voided surveys and interviews must not show up anywhere. Every
// read of them (in the API, the worker and the shared database code) has to
// use the `notVoided` filter, or say on the line above why it must see voided
// ones ("// voided-ok: <why>"). This test reads the code and fails when a read
// forgets; nobody has to remember it when writing a new screen or job.
//
// What counts as a read:
//   - prisma.submission / interview / recording / transcript: findMany,
//     findFirst, findUnique, their ...OrThrow forms, count, aggregate, groupBy
//     (a recording or transcript through a filtered `interview:`);
//   - a nested `submissions:` or `interviews:` (in include, select or _count);
//   - raw SQL that mentions the "Submission", "Interview", "Recording" or
//     "Transcript" table; it must say `"voidedAt" IS NULL`.
// Filtered means `notVoided` or `voidedAt: null`, nothing looser. The unsafe
// raw queries ($queryRawUnsafe...) can't be checked, so they are refused. A
// "voided-ok:" comment excuses one read, not every read of a statement.

const repo = resolve(import.meta.dirname, '../../..');
const roots = ['apps/api/src', 'apps/worker/src', 'packages/db/src'];

const READS = new Set(['findMany', 'findFirst', 'findUnique', 'findFirstOrThrow', 'findUniqueOrThrow', 'count', 'aggregate', 'groupBy']);
const MODELS = new Set(['submission', 'interview', 'recording', 'transcript']);
const RELATIONS = new Set(['submissions', 'interviews']);
/** Helpers whose result already holds the filter (checked below). */
const FILTERED_HELPERS = ['visibleInterview(', 'visibleTo('];
const FILTERED = /notVoided|voidedAt:\s*null\b/;
const RAW_TABLES = /"(Submission|Interview|Recording|Transcript)"/;
const RAW_FILTERED = /"voidedAt"\s+IS\s+NULL/i;
const UNSAFE = new Set(['$queryRawUnsafe', '$executeRawUnsafe']);

export interface Finding {
  file: string;
  line: number;
  text: string;
}

/** Whether this node is a read of the tables (see above), filtered or not. */
function isRead(node: ts.Node): boolean {
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
    const target = node.expression.expression;
    if (READS.has(node.expression.name.text) && ts.isPropertyAccessExpression(target) && MODELS.has(target.name.text)) return true;
  }
  if (ts.isPropertyAssignment(node) && RELATIONS.has(node.name.getText())) {
    return node.initializer.kind === ts.SyntaxKind.TrueKeyword || ts.isObjectLiteralExpression(node.initializer);
  }
  const template = ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node);
  if (ts.isTaggedTemplateExpression(node) || (template && !ts.isTaggedTemplateExpression(node.parent))) return RAW_TABLES.test(node.getText());
  return false;
}

function readsIn(node: ts.Node): number {
  let count = isRead(node) ? 1 : 0;
  ts.forEachChild(node, (child) => {
    count += readsIn(child);
  });
  return count;
}

function hasExcuse(node: ts.Node, source: ts.SourceFile): boolean {
  // The comment may sit above the read itself or above the statement it is
  // in, if that statement holds no other read.
  for (let n: ts.Node | undefined = node; n && !ts.isSourceFile(n); n = n.parent) {
    const comments = ts.getLeadingCommentRanges(source.text, n.getFullStart()) ?? [];
    if (comments.some((c) => source.text.slice(c.pos, c.end).includes('voided-ok:'))) return n === node || readsIn(n) === 1;
    if (ts.isStatement(n) && !ts.isBlock(n)) break;
  }
  return false;
}

const filtered = (text: string) => FILTERED.test(text) || FILTERED_HELPERS.some((h) => text.includes(h));

/** The reads in one file that forget the filter. */
export function unfilteredReads(fileName: string, text: string): Finding[] {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true);
  const findings: Finding[] = [];
  const report = (node: ts.Node) =>
    findings.push({
      file: fileName,
      line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1,
      text: node.getText().split('\n')[0]!.slice(0, 120),
    });

  const visit = (node: ts.Node) => {
    // prisma.submission.findMany({...})
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const method = node.expression.name.text;
      const target = node.expression.expression;
      if (READS.has(method) && ts.isPropertyAccessExpression(target) && MODELS.has(target.name.text)) {
        const args = node.arguments.map((a) => a.getText()).join(',');
        if (!filtered(args) && !hasExcuse(node, source)) report(node);
      }
      // Can't be checked: refused.
      if (UNSAFE.has(method)) report(node);
    }
    // include/select/_count: { submissions: true } or { interviews: { ... } }
    if (ts.isPropertyAssignment(node) && RELATIONS.has(node.name.getText())) {
      const value = node.initializer;
      const relation = value.kind === ts.SyntaxKind.TrueKeyword || ts.isObjectLiteralExpression(value);
      if (relation && !filtered(value.getText()) && !hasExcuse(node, source)) report(node);
    }
    // Raw SQL (the template itself; a tagged one is checked through it).
    const template = ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node);
    if (ts.isTaggedTemplateExpression(node) || (template && !ts.isTaggedTemplateExpression(node.parent))) {
      const sql = node.getText();
      if (RAW_TABLES.test(sql) && !RAW_FILTERED.test(sql) && !hasExcuse(node, source)) report(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return findings;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'generated' ? [] : sourceFiles(path);
    return name.endsWith('.ts') && !name.endsWith('.test.ts') ? [path] : [];
  });
}

describe('voided surveys and interviews are left out of every read', () => {
  const files = roots.flatMap((root) => sourceFiles(join(repo, root)));

  it('every read uses notVoided, or says why not (voided-ok:)', () => {
    const findings = files.flatMap((path) => unfilteredReads(relative(repo, path), readFileSync(path, 'utf8')));
    expect(findings, 'Add notVoided to these reads, or a "// voided-ok: <why>" comment above them').toEqual([]);
  });

  it('the helpers trusted to filter really do', () => {
    const text = files.map((path) => readFileSync(path, 'utf8')).join('\n');
    for (const helper of FILTERED_HELPERS) {
      const name = helper.slice(0, -1);
      const body = new RegExp(`(?:function|private) ${name}\\([^)]*\\)[^{]*\\{([\\s\\S]*?)\\n  ?\\}`).exec(text);
      expect(body, `${name} not found`).not.toBeNull();
      expect(body![1], `${name} must use notVoided`).toMatch(/notVoided/);
    }
  });

  it('notices a read that forgets (the check itself works)', () => {
    const forgetful = `
      async function a(db) {
        await db.submission.findMany({ where: { formVersionId } });
        await db.participant.findMany({ include: { submissions: true, interviews: { orderBy: { startedAt: 'asc' } } } });
        await db.$queryRaw\`SELECT * FROM "Interview" i WHERE i.id = \${id}\`;
      }
      async function b(db) {
        await db.submission.count({ where: { ...notVoided, formVersionId } });
        await db.participant.findMany({ include: { submissions: { where: notVoided } } });
        await db.$queryRaw\`SELECT 1 FROM "Submission" s WHERE s."voidedAt" IS NULL\`;
        // voided-ok: a test.
        await db.interview.findUnique({ where: { id } });
        await db.recording.findFirst({ where: { id, interview: notVoided } });
      }
      async function c(db) {
        await db.submission.findMany({ where: { voidedAt: { not: null } } });
        await db.recording.findUnique({ where: { id } });
        await db.$queryRaw\`SELECT 1 FROM "Transcript" t JOIN "Interview" i ON i."voidedAt" IS NOT NULL\`;
        await db.$queryRawUnsafe('SELECT 1');
        // voided-ok: excuses one read, not two.
        await Promise.all([db.submission.count(), db.interview.count()]);
      }`;
    expect(unfilteredReads('example.ts', forgetful).map((f) => f.line)).toEqual([3, 4, 4, 5, 16, 17, 18, 19, 21, 21]);
  });
});
