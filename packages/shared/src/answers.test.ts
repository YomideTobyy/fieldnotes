import { describe, expect, it } from 'vitest';
import {
  LONG_TEXT_MAX_LENGTH,
  SHORT_TEXT_MAX_LENGTH,
  validateAnswers,
  type AnswerError,
} from './answers.js';
import { formDefinitionSchema, type FormDefinition } from './form-definition.js';
import { householdForm, validHouseholdAnswers } from './test-support/household-form.js';

const form = formDefinitionSchema.parse(householdForm);

/** Valid answers with some values replaced. */
function answersWith(changes: Record<string, unknown>) {
  return { ...validHouseholdAnswers, ...changes };
}

/** Just "questionId:code" pairs, for compact assertions. */
function codes(errors: AnswerError[]): string[] {
  return errors.map((e) => `${e.questionId}:${e.code}`);
}

describe('validateAnswers', () => {
  it('returns no errors for a complete, valid set of answers', () => {
    expect(validateAnswers(form, validHouseholdAnswers)).toEqual([]);
  });

  it('accepts answers that went through JSON (as sent by the apps)', () => {
    const fromJson = JSON.parse(JSON.stringify(validHouseholdAnswers));
    expect(validateAnswers(form, fromJson)).toEqual([]);
  });

  describe('required questions', () => {
    it.each([
      ['missing', undefined],
      ['null', null],
      ['an empty string', ''],
      ['only spaces', '   '],
    ])('reports a required question whose answer is %s', (_case, value) => {
      const answers: Record<string, unknown> = answersWith({ respondent_name: value });
      if (value === undefined) delete answers.respondent_name;

      const errors = validateAnswers(form, answers);
      expect(errors).toEqual([
        {
          questionId: 'respondent_name',
          code: 'required',
          message: '"Respondent name" is required',
        },
      ]);
    });

    it('reports a required multiple-choice question answered with an empty list', () => {
      const pickForm = formDefinitionSchema.parse({
        questions: [
          {
            id: 'pick',
            type: 'multiple_choice',
            label: 'Pick some',
            required: true,
            choices: [
              { id: 'a', label: 'A' },
              { id: 'b', label: 'B' },
            ],
          },
        ],
      });
      expect(codes(validateAnswers(pickForm, { pick: [] }))).toEqual(['pick:required']);
    });

    it('treats text made only of invisible characters as unanswered', () => {
      expect(codes(validateAnswers(form, answersWith({ respondent_name: '​ ‍' })))).toEqual([
        'respondent_name:required',
      ]);
    });

    it('treats false and 0 as real answers, not as missing', () => {
      const zeroForm = formDefinitionSchema.parse({
        questions: [{ id: 'count', type: 'number', label: 'Count', required: true }],
      });
      expect(validateAnswers(zeroForm, { count: 0 })).toEqual([]);
      expect(validateAnswers(form, answersWith({ consent: false }))).toEqual([]);
    });

    it('lets optional questions be left out, null, or empty', () => {
      const { notes: _n, ...withoutNotes } = validHouseholdAnswers;
      expect(validateAnswers(form, withoutNotes)).toEqual([]);
      expect(validateAnswers(form, answersWith({ notes: null, assets: [] }))).toEqual([]);
    });

    it('reports every missing required question, in form order', () => {
      expect(codes(validateAnswers(form, {}))).toEqual([
        'respondent_name:required',
        'household_size:required',
        'water_source:required',
        'visit_date:required',
        'consent:required',
      ]);
    });
  });

  describe('types', () => {
    it.each([
      ['respondent_name', 42, 'invalid_type'],
      ['notes', ['a list'], 'invalid_type'],
      ['household_size', '4', 'invalid_type'],
      ['household_size', true, 'invalid_type'],
      ['water_source', ['well'], 'invalid_type'],
      ['assets', 'radio', 'invalid_type'],
      ['assets', ['radio', 7], 'invalid_type'],
      ['visit_date', 20261117, 'invalid_date'],
      ['consent', 'yes', 'invalid_type'],
      ['consent', 1, 'invalid_type'],
    ])('rejects %s = %j (%s)', (questionId, value, code) => {
      expect(codes(validateAnswers(form, answersWith({ [questionId]: value })))).toEqual([
        `${questionId}:${code}`,
      ]);
    });

    // "Skipped" must use null (or leave the key out). An empty value of the wrong
    // type is an error even on an optional question, so it never gets stored.
    it.each([
      ['number', 'household_size', ''],
      ['number', 'household_size', []],
      ['yes_no', 'consent', ''],
      ['yes_no', 'consent', []],
      ['multiple_choice', 'assets', ''],
      ['single_choice', 'water_source', []],
      ['date', 'visit_date', []],
      ['short_text', 'notes', []],
    ])('rejects an empty value of the wrong type on a %s question (%s = %j)', (_type, questionId, value) => {
      const optionalForm = formDefinitionSchema.parse({
        questions: householdForm.questions.map((q) => ({ ...q, required: false })),
      });
      const errors = validateAnswers(optionalForm, { [questionId]: value });
      expect(errors).toHaveLength(1);
      expect(errors[0].questionId).toBe(questionId);
      expect(['invalid_type', 'invalid_date']).toContain(errors[0].code);
    });

    it('rejects a sparse list (holes become null after JSON, so reject them up front)', () => {
      const sparse = [, 'radio'];
      expect(codes(validateAnswers(form, answersWith({ assets: sparse })))).toEqual([
        'assets:invalid_type',
      ]);
    });

    it('rejects numbers that JSON cannot carry (NaN, Infinity)', () => {
      for (const value of [Number.NaN, Number.POSITIVE_INFINITY]) {
        expect(codes(validateAnswers(form, answersWith({ household_size: value })))).toEqual([
          'household_size:invalid_type',
        ]);
      }
    });
  });

  describe('numbers', () => {
    it('accepts the limits themselves (min and max are inclusive)', () => {
      expect(validateAnswers(form, answersWith({ household_size: 1 }))).toEqual([]);
      expect(validateAnswers(form, answersWith({ household_size: 50 }))).toEqual([]);
    });

    it('reports a number below min or above max', () => {
      expect(validateAnswers(form, answersWith({ household_size: 0 }))).toEqual([
        {
          questionId: 'household_size',
          code: 'too_small',
          message: '"How many people live here?" must be at least 1',
        },
      ]);
      expect(codes(validateAnswers(form, answersWith({ household_size: 51 })))).toEqual([
        'household_size:too_large',
      ]);
    });

    it('treats a limit of 0 as a real limit', () => {
      const zeroForm = formDefinitionSchema.parse({
        questions: [{ id: 'n', type: 'number', label: 'N', required: true, min: 0, max: 0 }],
      });
      expect(validateAnswers(zeroForm, { n: 0 })).toEqual([]);
      expect(codes(validateAnswers(zeroForm, { n: -1 }))).toEqual(['n:too_small']);
      expect(codes(validateAnswers(zeroForm, { n: 1 }))).toEqual(['n:too_large']);
    });

    it('accepts decimals and negatives when the limits allow them', () => {
      const tempForm = formDefinitionSchema.parse({
        questions: [{ id: 'temp', type: 'number', label: 'Temperature', required: true }],
      });
      expect(validateAnswers(tempForm, { temp: -3.5 })).toEqual([]);
    });
  });

  describe('choices', () => {
    it('rejects a single-choice answer that is not one of the choice ids', () => {
      expect(validateAnswers(form, answersWith({ water_source: 'river' }))).toEqual([
        {
          questionId: 'water_source',
          code: 'invalid_choice',
          message: '"Main source of drinking water" has no choice "river"',
        },
      ]);
    });

    it('expects choice ids, not the labels shown on screen', () => {
      expect(codes(validateAnswers(form, answersWith({ water_source: 'Well' })))).toEqual([
        'water_source:invalid_choice',
      ]);
      expect(codes(validateAnswers(form, answersWith({ assets: ['Radio'] })))).toEqual([
        'assets:invalid_choice',
      ]);
    });

    it('lists every unknown id in a multiple-choice answer', () => {
      const [error] = validateAnswers(form, answersWith({ assets: ['radio', 'car', 'tv'] }));
      expect(error.code).toBe('invalid_choice');
      expect(error.message).toBe(
        '"Which of these does the household own?" has no choice "car", "tv"',
      );
    });

    it('rejects the same choice picked twice', () => {
      expect(codes(validateAnswers(form, answersWith({ assets: ['radio', 'radio'] })))).toEqual([
        'assets:duplicate_choice',
      ]);
    });
  });

  describe('dates', () => {
    it.each(['2026-11-17', '2024-02-29'])('accepts %s', (date) => {
      expect(validateAnswers(form, answersWith({ visit_date: date }))).toEqual([]);
    });

    it.each([
      '2026-02-29', // 2026 is not a leap year
      '2026-02-30',
      '2026-13-01',
      '2026-1-5',
      '17/11/2026',
      '2026-11-17T09:30:00Z', // a date, not a timestamp
    ])('rejects %s', (date) => {
      expect(codes(validateAnswers(form, answersWith({ visit_date: date })))).toEqual([
        'visit_date:invalid_date',
      ]);
    });
  });

  describe('storable text', () => {
    it.each([
      ['a NUL character', 'Tha\u0000ndi'],
      ['half of an emoji', 'Thandi \uD83D'],
    ])('rejects text containing %s, which Postgres cannot store', (_case, text) => {
      expect(validateAnswers(form, answersWith({ respondent_name: text }))).toEqual([
        {
          questionId: 'respondent_name',
          code: 'invalid_text',
          message: '"Respondent name" contains characters that cannot be stored',
        },
      ]);
    });

    it('accepts emoji, accents and line breaks', () => {
      expect(
        validateAnswers(form, answersWith({ respondent_name: 'Zoë 👩🏾‍🌾', notes: 'line 1\nline 2' })),
      ).toEqual([]);
    });
  });

  describe('text length', () => {
    it('applies the short and long text limits', () => {
      const ok = answersWith({
        respondent_name: 'a'.repeat(SHORT_TEXT_MAX_LENGTH),
        notes: 'a'.repeat(LONG_TEXT_MAX_LENGTH),
      });
      expect(validateAnswers(form, ok)).toEqual([]);

      const tooLong = answersWith({
        respondent_name: 'a'.repeat(SHORT_TEXT_MAX_LENGTH + 1),
        notes: 'a'.repeat(LONG_TEXT_MAX_LENGTH + 1),
      });
      expect(codes(validateAnswers(form, tooLong))).toEqual([
        'respondent_name:too_long',
        'notes:too_long',
      ]);
    });
  });

  describe('unknown question ids', () => {
    it('reports answers for questions the form does not have', () => {
      expect(validateAnswers(form, answersWith({ favourite_colour: 'blue' }))).toEqual([
        {
          questionId: 'favourite_colour',
          code: 'unknown_question',
          message: 'This form has no question with id "favourite_colour"',
        },
      ]);
    });

    it('reports an unknown question id even when its value is empty', () => {
      expect(codes(validateAnswers(form, answersWith({ old_question: null })))).toEqual([
        'old_question:unknown_question',
      ]);
    });

    it('is not fooled by built-in object property names', () => {
      // "constructor" exists on every JS object; it must not count as an answer.
      const trickyForm = formDefinitionSchema.parse({
        questions: [{ id: 'constructor', type: 'short_text', label: 'Builder', required: true }],
      });
      expect(codes(validateAnswers(trickyForm, {}))).toEqual(['constructor:required']);
      expect(validateAnswers(trickyForm, { constructor: 'Sipho' })).toEqual([]);

      // And a key like "toString" in the answers is just an unknown question.
      expect(codes(validateAnswers(form, answersWith({ toString: 'x' })))).toEqual([
        'toString:unknown_question',
      ]);
    });
  });

  it('reports several problems at once, unknown ids last', () => {
    const answers = {
      respondent_name: '',
      household_size: 'four',
      water_source: 'river',
      visit_date: '2026-02-30',
      consent: true,
      extra: 1,
    };
    expect(codes(validateAnswers(form, answers))).toEqual([
      'respondent_name:required',
      'household_size:invalid_type',
      'water_source:invalid_choice',
      'visit_date:invalid_date',
      'extra:unknown_question',
    ]);
  });

  describe('the answers value itself', () => {
    it.each([
      ['null', null],
      ['undefined', undefined],
      ['a string', 'answers'],
      ['a number', 42],
      ['an array', ['respondent_name']],
      ['a Map', new Map([['consent', true]])],
      ['a Date', new Date()],
    ])('rejects %s', (_case, answers) => {
      expect(validateAnswers(form, answers)).toEqual([
        {
          questionId: null,
          code: 'invalid_answers',
          message: 'Answers must be an object keyed by question id',
        },
      ]);
    });

    it('accepts an object without a prototype', () => {
      const bare = Object.assign(Object.create(null) as object, validHouseholdAnswers);
      expect(validateAnswers(form, bare)).toEqual([]);
    });
  });

  describe('message size (values come from devices and are echoed back)', () => {
    it('shortens a long value in the message', () => {
      const [error] = validateAnswers(form, answersWith({ water_source: 'x'.repeat(100_000) }));
      expect(error.code).toBe('invalid_choice');
      expect(error.message.length).toBeLessThan(120);
      expect(error.message).toContain('…');
    });

    it('names at most three unknown choices, then counts the rest', () => {
      const [error] = validateAnswers(form, answersWith({ assets: ['a', 'b', 'c', 'd', 'e'] }));
      expect(error.message).toBe(
        '"Which of these does the household own?" has no choice "a", "b", "c" and 2 more',
      );
    });

    it('lists at most 20 unknown question ids, then one summary error', () => {
      const extra = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`extra_${i}`, 1]));
      const errors = validateAnswers(form, answersWith(extra));
      expect(errors).toHaveLength(21);
      expect(errors.at(-1)).toEqual({
        questionId: null,
        code: 'unknown_question',
        message: '...and 5 more answers for questions this form does not have',
      });
    });

    it('shortens a huge unknown key', () => {
      const [error] = validateAnswers(form, answersWith({ ['k'.repeat(100_000)]: 1 }));
      expect(error.code).toBe('unknown_question');
      expect(error.message.length).toBeLessThan(120);
      expect(error.questionId?.length).toBeLessThanOrEqual(65);
    });
  });

  it('returns a proper error for a question type it does not know', () => {
    // E.g. an older app given a form that uses a type added later.
    const newerForm = {
      questions: [{ id: 'mood', type: 'rating', label: 'Mood', required: true }],
    } as unknown as FormDefinition;
    expect(validateAnswers(newerForm, { mood: 4 })).toEqual([
      {
        questionId: 'mood',
        code: 'unsupported_question',
        message: 'Question type "rating" is not supported by this version',
      },
    ]);
  });
});
