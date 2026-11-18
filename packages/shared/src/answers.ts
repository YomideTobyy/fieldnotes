import { z } from 'zod';
import type { FormDefinition, Question } from './form-definition.js';
import { isBlank, isStorableText, preview } from './text.js';

// Answers are stored in Submission.answersJson as { [questionId]: value }:
//
//   short_text, long_text  -> string
//   number                 -> number
//   single_choice          -> choice id (string)
//   multiple_choice        -> array of choice ids
//   date                   -> "YYYY-MM-DD"
//   yes_no                 -> true / false
//
// A question counts as unanswered when its key is missing or its value is null.
// String-valued questions (text, single choice, date) also count a blank string
// as unanswered, and multiple choice counts an empty list. Any other value of
// the wrong type, e.g. "" for a number, is an error, never a skipped answer.

export type AnswerValue = string | number | boolean | string[];
export type Answers = Record<string, AnswerValue | null>;

export const SHORT_TEXT_MAX_LENGTH = 500;
export const LONG_TEXT_MAX_LENGTH = 10_000;

/** At most this many unknown_question errors are listed one by one. */
const MAX_UNKNOWN_QUESTION_ERRORS = 20;
/** At most this many unknown choice ids are named in one message. */
const MAX_NAMED_CHOICES = 3;

export type AnswerErrorCode =
  | 'invalid_answers' // the answers value is not a plain object at all
  | 'unknown_question' // an answer for a question id the form does not have
  | 'required' // a required question has no answer
  | 'invalid_type' // e.g. text where a number is expected
  | 'invalid_text' // text that cannot be stored (NUL character, broken emoji)
  | 'invalid_choice' // a choice id that is not in the question's choices
  | 'duplicate_choice' // the same choice picked twice in a multiple-choice answer
  | 'too_small' // number below min
  | 'too_large' // number above max
  | 'too_long' // text longer than allowed
  | 'invalid_date' // not a real calendar date in YYYY-MM-DD form
  | 'unsupported_question'; // a question type this version of the code does not know

export interface AnswerError {
  /** The question the error is about; null when it is not about one question. */
  questionId: string | null;
  /** Stable, machine-readable: apps can translate or style errors by code. */
  code: AnswerErrorCode;
  /** Human-readable English explanation. User-supplied values are shortened. */
  message: string;
}

const isoDate = z.iso.date();

/**
 * Checks a set of answers against a form definition.
 * Returns every problem found, at most one per question, in form order,
 * followed by unknown question ids. An empty array means the answers are valid.
 *
 * `form` must already be a valid FormDefinition (parse it with
 * formDefinitionSchema first). `answers` can be anything, e.g. parsed JSON
 * from a request body or local storage.
 */
export function validateAnswers(form: FormDefinition, answers: unknown): AnswerError[] {
  if (!isPlainObject(answers)) {
    return [
      {
        questionId: null,
        code: 'invalid_answers',
        message: 'Answers must be an object keyed by question id',
      },
    ];
  }

  const errors: AnswerError[] = [];

  for (const question of form.questions) {
    // Object.hasOwn, not answers[id]: a question id such as "constructor" would
    // otherwise read a built-in property of every JavaScript object.
    const value = Object.hasOwn(answers, question.id) ? answers[question.id] : undefined;

    if (isUnanswered(question, value)) {
      if (question.required) {
        errors.push(error(question, 'required', 'is required'));
      }
      continue;
    }

    const problem = checkAnswer(question, value);
    if (problem) {
      errors.push(problem);
    }
  }

  const questionIds = new Set(form.questions.map((q) => q.id));
  const unknownKeys = Object.keys(answers).filter((key) => !questionIds.has(key));
  for (const key of unknownKeys.slice(0, MAX_UNKNOWN_QUESTION_ERRORS)) {
    errors.push({
      questionId: preview(key, 64),
      code: 'unknown_question',
      message: `This form has no question with id "${preview(key)}"`,
    });
  }
  const unlisted = unknownKeys.length - MAX_UNKNOWN_QUESTION_ERRORS;
  if (unlisted > 0) {
    errors.push({
      questionId: null,
      code: 'unknown_question',
      message: `...and ${unlisted} more answers for questions this form does not have`,
    });
  }

  return errors;
}

function checkAnswer(question: Question, value: unknown): AnswerError | null {
  switch (question.type) {
    case 'short_text':
    case 'long_text': {
      if (typeof value !== 'string') {
        return error(question, 'invalid_type', 'must be text');
      }
      if (!isStorableText(value)) {
        return error(question, 'invalid_text', 'contains characters that cannot be stored');
      }
      const max =
        question.type === 'short_text' ? SHORT_TEXT_MAX_LENGTH : LONG_TEXT_MAX_LENGTH;
      if (value.length > max) {
        return error(question, 'too_long', `must be at most ${max} characters`);
      }
      return null;
    }

    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return error(question, 'invalid_type', 'must be a number');
      }
      if (question.min !== undefined && value < question.min) {
        return error(question, 'too_small', `must be at least ${question.min}`);
      }
      if (question.max !== undefined && value > question.max) {
        return error(question, 'too_large', `must be at most ${question.max}`);
      }
      return null;
    }

    case 'single_choice': {
      if (typeof value !== 'string') {
        return error(question, 'invalid_type', 'must be one choice id');
      }
      if (!question.choices.some((c) => c.id === value)) {
        return error(question, 'invalid_choice', `has no choice "${preview(value)}"`);
      }
      return null;
    }

    case 'multiple_choice': {
      // Array.from turns holes in a sparse array ([, "a"]) into undefined, so
      // they are caught here instead of slipping past every()/filter().
      const picked: unknown[] = Array.isArray(value) ? Array.from(value) : [];
      if (!Array.isArray(value) || !picked.every((v) => typeof v === 'string')) {
        return error(question, 'invalid_type', 'must be a list of choice ids');
      }
      const valid = new Set(question.choices.map((c) => c.id));
      const unknown = (picked as string[]).filter((v) => !valid.has(v));
      if (unknown.length > 0) {
        const named = unknown.slice(0, MAX_NAMED_CHOICES).map((v) => `"${preview(v)}"`);
        const more = unknown.length - named.length;
        return error(
          question,
          'invalid_choice',
          `has no choice ${named.join(', ')}${more > 0 ? ` and ${more} more` : ''}`,
        );
      }
      if (new Set(picked).size !== picked.length) {
        return error(question, 'duplicate_choice', 'lists the same choice more than once');
      }
      return null;
    }

    case 'date': {
      if (typeof value !== 'string' || !isoDate.safeParse(value).success) {
        return error(question, 'invalid_date', 'must be a real date written as YYYY-MM-DD');
      }
      return null;
    }

    case 'yes_no': {
      if (typeof value !== 'boolean') {
        return error(question, 'invalid_type', 'must be true (yes) or false (no)');
      }
      return null;
    }

    default: {
      // Compile time: TypeScript errors here if a new question type is added to
      // the schema but not handled above.
      const unhandled: never = question;
      // Run time: an older app given a newer form, or an unparsed definition.
      const { id, type } = unhandled as { id: string; type: unknown };
      return {
        questionId: id,
        code: 'unsupported_question',
        message: `Question type "${preview(String(type))}" is not supported by this version`,
      };
    }
  }
}

function error(question: Question, code: AnswerErrorCode, problem: string): AnswerError {
  return { questionId: question.id, code, message: `"${question.label}" ${problem}` };
}

function isUnanswered(question: Question, value: unknown): boolean {
  if (value === undefined || value === null) {
    return true;
  }
  switch (question.type) {
    case 'short_text':
    case 'long_text':
    case 'single_choice':
    case 'date':
      return typeof value === 'string' && isBlank(value);
    case 'multiple_choice':
      return Array.isArray(value) && value.length === 0;
    default:
      return false;
  }
}

/** A plain {...} object: what JSON.parse produces. Arrays, Maps, Dates etc. are not. */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
