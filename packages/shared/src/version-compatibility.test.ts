import { describe, expect, it } from 'vitest';
import { formDefinitionSchema, type FormDefinition } from './form-definition.js';
import { checkVersionCompatibility } from './version-compatibility.js';

const v1: FormDefinition = formDefinitionSchema.parse({
  questions: [
    {
      id: 'gender',
      type: 'single_choice',
      label: 'Gender',
      required: true,
      choices: [
        { id: 'f', label: 'Female' },
        { id: 'm', label: 'Male' },
      ],
    },
    { id: 'age', type: 'number', label: 'Age', required: true },
  ],
});

describe('checkVersionCompatibility', () => {
  it('accepts reworded labels, new questions, removed questions and changed options', () => {
    const next = formDefinitionSchema.parse({
      questions: [
        { id: 'age', type: 'number', label: 'Age in years', required: false, min: 0 },
        { id: 'has_phone', type: 'yes_no', label: 'Owns a phone?', required: true },
      ],
    });
    expect(checkVersionCompatibility([{ version: 1, definition: v1 }], next)).toEqual([]);
  });

  it('accepts anything when nothing has been published yet', () => {
    expect(checkVersionCompatibility([], v1)).toEqual([]);
  });

  it('rejects an existing question id with a different type, saying where and why', () => {
    const next = formDefinitionSchema.parse({
      questions: [
        { id: 'age', type: 'number', label: 'Age', required: true },
        { id: 'gender', type: 'short_text', label: 'Gender (free text)', required: true },
      ],
    });
    expect(checkVersionCompatibility([{ version: 1, definition: v1 }], next)).toEqual([
      {
        path: 'questions.1.type',
        message:
          'Question id "gender" was a single_choice question in version 1, so it cannot ' +
          'become short_text. Keep the type, or use a new id for a new question.',
      },
    ]);
  });

  it('treats single and multiple choice as different types (their answers differ)', () => {
    const next = formDefinitionSchema.parse({
      questions: [{ ...v1.questions[0], type: 'multiple_choice' }],
    });
    expect(checkVersionCompatibility([{ version: 1, definition: v1 }], next)).toHaveLength(1);
  });

  it('remembers ids from older versions, even if a later version removed them', () => {
    const v2 = formDefinitionSchema.parse({
      questions: [{ id: 'age', type: 'number', label: 'Age', required: true }],
    });
    const v3 = formDefinitionSchema.parse({
      questions: [{ id: 'gender', type: 'yes_no', label: 'Is female?', required: true }],
    });
    const issues = checkVersionCompatibility(
      [
        { version: 2, definition: v2 },
        { version: 1, definition: v1 }, // order does not matter
      ],
      v3,
    );
    expect(issues.map((i) => i.path)).toEqual(['questions.0.type']);
    expect(issues[0].message).toContain('in version 1');
  });
});
