import { describe, expect, it } from 'vitest';
import { formDefinitionSchema, MAX_CHOICES, MAX_QUESTIONS } from './form-definition.js';
import { householdForm } from './test-support/household-form.js';

/** Parses and returns the issues as "path: message" strings, for readable assertions. */
function issues(input: unknown): string[] {
  const result = formDefinitionSchema.safeParse(input);
  return result.success
    ? []
    : result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
}

/** householdForm with one question replaced (or appended when index is past the end). */
function withQuestion(index: number, question: unknown) {
  const questions: unknown[] = [...householdForm.questions];
  questions[index] = question;
  return { questions };
}

describe('formDefinitionSchema', () => {
  it('accepts a form that uses every question type', () => {
    const result = formDefinitionSchema.safeParse(householdForm);
    expect(result.success).toBe(true);
    expect(result.data?.questions.map((q) => q.type)).toEqual([
      'short_text',
      'long_text',
      'number',
      'single_choice',
      'multiple_choice',
      'date',
      'yes_no',
    ]);
  });

  it('survives a JSON round trip unchanged (as stored in FormVersion.schemaJson)', () => {
    const stored = JSON.parse(JSON.stringify(formDefinitionSchema.parse(householdForm)));
    expect(formDefinitionSchema.parse(stored)).toEqual(stored);
  });

  describe('question ids', () => {
    it('rejects two questions with the same id, pointing at the second one', () => {
      const duplicate = { id: 'notes', type: 'yes_no', label: 'Again?', required: false };
      expect(issues(withQuestion(7, duplicate))).toEqual([
        'questions.7.id: Duplicate question id "notes"',
      ]);
    });

    // One-question forms, so only the id format is being tested.
    const formWithId = (id: string) => ({
      questions: [{ id, type: 'yes_no', label: 'Q', required: false }],
    });

    it.each([
      ['an empty id', ''],
      ['spaces', 'household size'],
      ['upper-case letters', 'HouseholdSize'],
      ['upper-case letters after the first character', 'householdSize'],
      ['a dot', 'q.1'],
      ['a leading underscore (e.g. __proto__)', '__proto__'],
      ['more than 64 characters', 'q'.repeat(65)],
    ])('rejects %s', (_case, id) => {
      expect(issues(formWithId(id))).toHaveLength(1);
    });

    it.each(['q1', 'household_size', 'section-2_q3', '99', 'q'.repeat(64)])(
      'accepts "%s"',
      (id) => {
        expect(issues(formWithId(id))).toEqual([]);
      },
    );
  });

  describe('choice questions', () => {
    const choiceQuestion = (choices: unknown[], type = 'single_choice') => ({
      id: 'pick',
      type,
      label: 'Pick one',
      required: true,
      choices,
    });

    it.each(['single_choice', 'multiple_choice'])('%s needs at least two choices', (type) => {
      const oneChoice = choiceQuestion([{ id: 'a', label: 'A' }], type);
      expect(issues(withQuestion(0, oneChoice))).toEqual([
        'questions.0.choices: Choice questions need at least two choices',
      ]);
    });

    it('rejects a choice question with no choices list', () => {
      const { choices: _omitted, ...noChoices } = choiceQuestion([]);
      expect(issues(withQuestion(0, noChoices))).toHaveLength(1);
    });

    it('rejects duplicate choice ids within a question', () => {
      const question = choiceQuestion([
        { id: 'a', label: 'A' },
        { id: 'b', label: 'B' },
        { id: 'a', label: 'A again' },
      ]);
      expect(issues(withQuestion(0, question))).toEqual([
        'questions.0.choices.2.id: Duplicate choice id "a"',
      ]);
    });

    it.each([
      ['an id with spaces', { id: 'piped water', label: 'Piped water' }, 'choices.0.id'],
      ['an upper-case id', { id: 'Piped', label: 'Piped water' }, 'choices.0.id'],
      ['a blank label', { id: 'piped', label: '  ' }, 'choices.0.label'],
      ['a missing id', { label: 'Piped water' }, 'choices.0.id'],
      ['a missing label', { id: 'piped' }, 'choices.0.label'],
    ])('rejects a choice with %s', (_case, badChoice, path) => {
      const question = choiceQuestion([badChoice, { id: 'well', label: 'Well' }]);
      expect(issues(withQuestion(0, question))).toEqual([
        expect.stringMatching(new RegExp(`^questions\\.0\\.${path.replace('.', '\\.')}: `)),
      ]);
    });

    it('allows the same choice id in different questions', () => {
      const yesNoish = [
        { id: 'yes', label: 'Yes' },
        { id: 'no', label: 'No' },
      ];
      const form = {
        questions: [
          { ...choiceQuestion(yesNoish), id: 'q1' },
          { ...choiceQuestion(yesNoish), id: 'q2' },
        ],
      };
      expect(issues(form)).toEqual([]);
    });
  });

  describe('number questions', () => {
    const numberQuestion = (extra: object) => ({
      id: 'age',
      type: 'number',
      label: 'Age',
      required: true,
      ...extra,
    });

    it('accepts no limits, one limit, or min equal to max', () => {
      for (const limits of [{}, { min: 0 }, { max: 120 }, { min: 5, max: 5 }]) {
        expect(issues(withQuestion(0, numberQuestion(limits)))).toEqual([]);
      }
    });

    it.each([
      { min: 10, max: 1 },
      { min: 0, max: -5 }, // a limit of 0 must count as a real limit
    ])('rejects min greater than max: %j', (limits) => {
      expect(issues(withQuestion(0, numberQuestion(limits)))).toEqual([
        'questions.0.max: min must not be greater than max',
      ]);
    });

    it('rejects a non-numeric limit', () => {
      expect(issues(withQuestion(0, numberQuestion({ min: '1' })))).toHaveLength(1);
    });
  });

  describe('strictness (the definition is stored forever)', () => {
    it('rejects a misspelled key instead of silently dropping it', () => {
      const typo = { id: 'q', type: 'yes_no', label: 'Q', required: false, requird: true };
      expect(issues(withQuestion(0, typo))).toEqual(['questions.0: Unrecognized key: "requird"']);
    });

    // One case per object shape in the schema: every one of them must be strict.
    it.each(householdForm.questions.map((q) => [q.type, q] as const))(
      'rejects an unknown key on a %s question',
      (_type, question) => {
        const index = householdForm.questions.indexOf(question);
        expect(issues(withQuestion(index, { ...question, step: 1 }))).toEqual([
          `questions.${index}: Unrecognized key: "step"`,
        ]);
      },
    );

    it('rejects an unknown key on a choice', () => {
      const question = householdForm.questions[3] as { choices: object[] };
      const choices = [{ ...question.choices[0], value: 1 }, ...question.choices.slice(1)];
      expect(issues(withQuestion(3, { ...question, choices }))).toEqual([
        'questions.3.choices.0: Unrecognized key: "value"',
      ]);
    });

    it('rejects an unknown key on the form itself', () => {
      expect(issues({ ...householdForm, title: 'Household survey' })).toEqual([
        ': Unrecognized key: "title"',
      ]);
    });

    it('rejects options that belong to another question type', () => {
      const textWithChoices = {
        id: 'q',
        type: 'short_text',
        label: 'Q',
        required: false,
        choices: [
          { id: 'a', label: 'A' },
          { id: 'b', label: 'B' },
        ],
      };
      expect(issues(withQuestion(0, textWithChoices)).join()).toMatch(/choices/);
    });

    it('rejects an unknown question type', () => {
      const slider = { id: 'q', type: 'slider', label: 'Q', required: false };
      expect(issues(withQuestion(0, slider))).toHaveLength(1);
    });

    it('requires the required flag to be given explicitly', () => {
      const noFlag = { id: 'q', type: 'yes_no', label: 'Q' };
      expect(issues(withQuestion(0, noFlag))).toHaveLength(1);
    });

    it.each([
      ['spaces only', '   '],
      ['zero-width characters only', '​‍'],
    ])('rejects a label of %s', (_case, label) => {
      const blank = { id: 'q', type: 'yes_no', label, required: false };
      expect(issues(withQuestion(0, blank))).toEqual(['questions.0.label: Required']);
    });

    it.each([
      ['a NUL character', 'Age\u0000'],
      ['half of an emoji', 'Mood \uD83D'],
    ])('rejects a label containing %s (Postgres cannot store it)', (_case, label) => {
      const bad = { id: 'q', type: 'yes_no', label, required: false };
      expect(issues(withQuestion(0, bad))).toEqual([
        'questions.0.label: Contains characters that cannot be stored',
      ]);
    });

    it('accepts labels with emoji and accents, and limits length to 500', () => {
      const ok = { id: 'q', type: 'yes_no', label: 'Ça va? 👍🏽', required: false };
      expect(issues(withQuestion(0, ok))).toEqual([]);
      const long = { ...ok, label: 'a'.repeat(501) };
      expect(issues(withQuestion(0, long))).toHaveLength(1);
    });

    it('caps the number of questions and of choices', () => {
      const yesNo = (i: number) => ({ id: `q${i}`, type: 'yes_no', label: 'Q', required: false });
      const atLimit = { questions: Array.from({ length: MAX_QUESTIONS }, (_, i) => yesNo(i)) };
      expect(issues(atLimit)).toEqual([]);
      expect(issues({ questions: [...atLimit.questions, yesNo(MAX_QUESTIONS)] })).toEqual([
        `questions: A form can have at most ${MAX_QUESTIONS} questions`,
      ]);

      const choices = Array.from({ length: MAX_CHOICES + 1 }, (_, i) => ({ id: `c${i}`, label: 'C' }));
      const tooMany = { id: 'q', type: 'single_choice', label: 'Q', required: false, choices };
      expect(issues({ questions: [tooMany] })).toEqual([
        `questions.0.choices: Choice questions can have at most ${MAX_CHOICES} choices`,
      ]);
    });

    it('rejects a form with no questions', () => {
      expect(issues({ questions: [] })).toEqual([
        'questions: A form needs at least one question',
      ]);
    });

    it.each([null, [], 'form', 42])('rejects %j as a whole form', (input) => {
      expect(issues(input)).not.toEqual([]);
    });
  });
});
