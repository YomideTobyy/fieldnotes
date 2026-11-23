import { z } from 'zod';
import { isBlank, isStorableText } from './text.js';

// The shape of FormVersion.schemaJson. A published version is frozen forever,
// so this schema is strict: unknown keys are errors, not silently dropped
// (a typo like "requird": true would otherwise turn a required question optional).

// ---------------------------------------------------------------------------
// Building blocks
// ---------------------------------------------------------------------------

/**
 * Stable identifier for a question or a choice. It never changes between form
 * versions, because stored answers and exports refer to it.
 * Lower-case letters, digits, "_" and "-", starting with a letter or digit.
 */
export const stableIdSchema = z
  .string()
  .regex(
    /^[a-z0-9][a-z0-9_-]{0,63}$/,
    'Must be 1-64 characters: lower-case letters, digits, "_" or "-", starting with a letter or digit',
  );

const labelSchema = z
  .string()
  .trim()
  .max(500)
  .refine((label) => !isBlank(label), 'Required')
  .refine(isStorableText, 'Contains characters that cannot be stored');

export const choiceSchema = z.strictObject({
  /** Stored in answers. Never reuse an id for a different meaning. */
  id: stableIdSchema,
  /** Shown to the enumerator. Can be reworded in a later version. */
  label: labelSchema,
});
export type Choice = z.infer<typeof choiceSchema>;

// Generous upper bounds, so a form's size is a deliberate limit and not an
// accident of the HTTP body limit (1 MB, see apps/api/src/configure-app.ts).
export const MAX_QUESTIONS = 500;
export const MAX_CHOICES = 500;

const choicesSchema = z
  .array(choiceSchema)
  .min(2, 'Choice questions need at least two choices')
  .max(MAX_CHOICES, `Choice questions can have at most ${MAX_CHOICES} choices`)
  .superRefine((choices, ctx) => {
    const seen = new Set<string>();
    choices.forEach((choice, index) => {
      if (seen.has(choice.id)) {
        ctx.addIssue({
          code: 'custom',
          message: `Duplicate choice id "${choice.id}"`,
          path: [index, 'id'],
        });
      }
      seen.add(choice.id);
    });
  });

// Fields every question has.
const questionBase = {
  id: stableIdSchema,
  label: labelSchema,
  required: z.boolean(),
  /**
   * The answer identifies a person (a name, phone number, ID number,
   * address...). Such answers are never sent to the AI analysis, and their
   * values are removed from the answers that are (see redaction.ts).
   */
  personal: z.boolean().optional(),
};

// ---------------------------------------------------------------------------
// Question types
// ---------------------------------------------------------------------------

export const shortTextQuestionSchema = z.strictObject({
  type: z.literal('short_text'),
  ...questionBase,
});

export const longTextQuestionSchema = z.strictObject({
  type: z.literal('long_text'),
  ...questionBase,
});

export const numberQuestionSchema = z
  .strictObject({
    type: z.literal('number'),
    ...questionBase,
    /** Smallest allowed answer (inclusive). */
    min: z.number().optional(),
    /** Largest allowed answer (inclusive). */
    max: z.number().optional(),
  })
  .refine((q) => q.min === undefined || q.max === undefined || q.min <= q.max, {
    message: 'min must not be greater than max',
    path: ['max'],
  });

export const singleChoiceQuestionSchema = z.strictObject({
  type: z.literal('single_choice'),
  ...questionBase,
  choices: choicesSchema,
});

export const multipleChoiceQuestionSchema = z.strictObject({
  type: z.literal('multiple_choice'),
  ...questionBase,
  choices: choicesSchema,
});

export const dateQuestionSchema = z.strictObject({
  type: z.literal('date'),
  ...questionBase,
});

export const yesNoQuestionSchema = z.strictObject({
  type: z.literal('yes_no'),
  ...questionBase,
});

/** Any question. The "type" field decides which of the shapes above applies. */
export const questionSchema = z.discriminatedUnion('type', [
  shortTextQuestionSchema,
  longTextQuestionSchema,
  numberQuestionSchema,
  singleChoiceQuestionSchema,
  multipleChoiceQuestionSchema,
  dateQuestionSchema,
  yesNoQuestionSchema,
]);
export type Question = z.infer<typeof questionSchema>;
export type QuestionType = Question['type'];

// ---------------------------------------------------------------------------
// Form definition
// ---------------------------------------------------------------------------

export const formDefinitionSchema = z
  .strictObject({
    /** Shown in this order. */
    questions: z
      .array(questionSchema)
      .min(1, 'A form needs at least one question')
      .max(MAX_QUESTIONS, `A form can have at most ${MAX_QUESTIONS} questions`),
  })
  .superRefine((form, ctx) => {
    const seen = new Set<string>();
    form.questions.forEach((question, index) => {
      if (seen.has(question.id)) {
        ctx.addIssue({
          code: 'custom',
          message: `Duplicate question id "${question.id}"`,
          path: ['questions', index, 'id'],
        });
      }
      seen.add(question.id);
    });
  });
export type FormDefinition = z.infer<typeof formDefinitionSchema>;
