import type { FormVersion } from '@fieldnotes/shared';
import { describe, expect, it } from 'vitest';
import {
  editorPath,
  fromDefinition,
  idFromLabel,
  locksFrom,
  newQuestion,
  toDefinition,
  validate,
  type EditorQuestion,
} from './form-editing';

const v1 = {
  version: 1,
  publishedAt: '2026-01-01T00:00:00.000Z',
  schemaJson: {
    questions: [
      { id: 'size', type: 'number', label: 'Household size', required: true, min: 1 },
      {
        id: 'water',
        type: 'single_choice',
        label: 'Water source',
        required: true,
        choices: [
          { id: 'piped', label: 'Piped' },
          { id: 'well', label: 'Well' },
        ],
      },
    ],
  },
} as Pick<FormVersion, 'publishedAt' | 'schemaJson' | 'version'>;

const draft = (overrides: Partial<EditorQuestion> = {}): EditorQuestion => ({
  ...newQuestion('short_text', new Set()),
  label: 'Notes',
  id: 'notes',
  ...overrides,
});

describe('form editing', () => {
  it('makes stable ids from labels: lower-case, ASCII, unique', () => {
    expect(idFromLabel('Household size', new Set())).toBe('household_size');
    expect(idFromLabel('  Café owner?  ', new Set())).toBe('cafe_owner');
    expect(idFromLabel('Household size', new Set(['household_size', 'household_size_2']))).toBe('household_size_3');
    expect(idFromLabel('???', new Set())).toBe('question');
    expect(idFromLabel('', new Set(['choice']), 'choice')).toBe('choice_2');
    expect(idFromLabel('x'.repeat(100), new Set())).toHaveLength(48);
  });

  it('round-trips a definition through the editor unchanged', () => {
    const questions = fromDefinition(v1.schemaJson);
    expect(toDefinition(questions)).toEqual(v1.schemaJson);
  });

  it('keeps only the fields of the chosen type (e.g. after switching type)', () => {
    const q = { ...fromDefinition(v1.schemaJson)[1]!, type: 'short_text' as const };
    expect(toDefinition([q]).questions[0]).toEqual({ id: 'water', type: 'short_text', label: 'Water source', required: true });
    const n = draft({ type: 'number', min: ' 0 ', max: '', personal: true });
    expect(toDefinition([n]).questions[0]).toEqual({ id: 'notes', type: 'number', label: 'Notes', required: false, personal: true, min: 0 });
  });

  it('locks ids and types used by published versions', () => {
    const locks = locksFrom([v1, { version: 2, publishedAt: null, schemaJson: { questions: [] } }]);
    expect([...locks.questionTypes]).toEqual([
      ['size', 'number'],
      ['water', 'single_choice'],
    ]);
    expect([...locks.choices]).toEqual(['water/piped', 'water/well']);
  });

  it('validates with the API rules, including type changes of published ids', () => {
    const ok = validate(fromDefinition(v1.schemaJson), [v1]);
    expect(ok.issues).toEqual([]);
    expect(ok.definition).toEqual(v1.schemaJson);

    const empty = validate([], [v1]);
    expect(empty.issues).toEqual([{ path: 'questions', message: 'A form needs at least one question' }]);

    const broken = validate([draft({ label: '  ', id: 'Bad Id' }), draft({ type: 'number', min: 'abc' })], []);
    const paths = broken.issues.map((i) => i.path);
    expect(paths).toContain('questions.0.label');
    expect(paths).toContain('questions.0.id');
    expect(paths).toContain('questions.1.min');

    const retyped = fromDefinition(v1.schemaJson);
    retyped[0] = { ...retyped[0]!, type: 'short_text' };
    const conflict = validate(retyped, [v1]);
    expect(conflict.definition).toBeNull();
    expect(conflict.issues[0]).toMatchObject({ path: 'questions.0.type' });
    expect(conflict.issues[0]!.message).toMatch(/was a number question in version 1/);
  });

  it('maps API issue paths onto the editor', () => {
    expect(editorPath('schemaJson.questions.2.label')).toBe('questions.2.label');
    expect(editorPath('schemaJson')).toBe('');
  });
});
