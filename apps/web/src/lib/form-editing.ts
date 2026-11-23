import {
  checkVersionCompatibility,
  formDefinitionSchema,
  type FormDefinition,
  type FormVersion,
  type Question,
  type QuestionType,
  type StoredFormDefinition,
} from '@fieldnotes/shared';

// The form editor's logic, kept apart from the React component so it can be
// tested on its own. It runs in the browser: the same Zod rules as the API
// (from @fieldnotes/shared) check the draft before it is sent.

export const QUESTION_TYPES: { type: QuestionType; label: string }[] = [
  { type: 'short_text', label: 'Short text' },
  { type: 'long_text', label: 'Long text' },
  { type: 'number', label: 'Number' },
  { type: 'single_choice', label: 'Single choice' },
  { type: 'multiple_choice', label: 'Multiple choice' },
  { type: 'date', label: 'Date' },
  { type: 'yes_no', label: 'Yes / no' },
];

export function typeLabel(type: QuestionType): string {
  return QUESTION_TYPES.find((t) => t.type === type)?.label ?? type;
}

export const isChoiceType = (type: QuestionType) => type === 'single_choice' || type === 'multiple_choice';

/** A choice while being edited. `key` is for React only; `id` is what gets stored. */
export interface EditorChoice {
  key: string;
  id: string;
  label: string;
  /** Once someone edits the id by hand, it stops following the label. */
  idEdited: boolean;
}

/** A question while being edited: every field of every type, as typed. */
export interface EditorQuestion {
  key: string;
  id: string;
  idEdited: boolean;
  label: string;
  type: QuestionType;
  required: boolean;
  personal: boolean;
  /** Text as typed in the number fields ("" = no limit). */
  min: string;
  max: string;
  choices: EditorChoice[];
}

let nextKey = 0;
/** Keys for React lists (not crypto: they only need to be unique on this page). */
export const newKey = () => `k${(nextKey += 1)}`;

/**
 * A stable id made from a label: "Household size" -> "household_size".
 * Unique among `taken` (adds _2, _3...). Matches the shared id rules.
 */
export function idFromLabel(label: string, taken: ReadonlySet<string>, fallback = 'question'): string {
  let base = label
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '') // é -> e
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  if (!base) base = fallback;
  let id = base;
  for (let n = 2; taken.has(id); n += 1) id = `${base}_${n}`;
  return id;
}

/** Ids already used by published versions: they (and question types) can't change. */
export interface Locks {
  /** question id -> its type in the latest published version that has it */
  questionTypes: Map<string, QuestionType>;
  /** "questionId/choiceId" of every published choice */
  choices: Set<string>;
}

export function locksFrom(versions: Pick<FormVersion, 'publishedAt' | 'schemaJson' | 'version'>[]): Locks {
  const locks: Locks = { questionTypes: new Map(), choices: new Set() };
  const published = versions.filter((v) => v.publishedAt !== null).sort((a, b) => a.version - b.version);
  for (const version of published) {
    for (const question of version.schemaJson.questions as Question[]) {
      locks.questionTypes.set(question.id, question.type);
      if (question.type === 'single_choice' || question.type === 'multiple_choice') {
        for (const choice of question.choices) locks.choices.add(`${question.id}/${choice.id}`);
      }
    }
  }
  return locks;
}

export function fromDefinition(definition: StoredFormDefinition): EditorQuestion[] {
  return (definition.questions as Question[]).map((q) => ({
    key: newKey(),
    id: q.id,
    idEdited: true, // existing ids never follow the label
    label: q.label,
    type: q.type,
    required: q.required,
    personal: q.personal === true,
    min: q.type === 'number' && q.min !== undefined ? String(q.min) : '',
    max: q.type === 'number' && q.max !== undefined ? String(q.max) : '',
    choices: isChoiceType(q.type) && 'choices' in q
      ? q.choices.map((c) => ({ key: newKey(), id: c.id, label: c.label, idEdited: true }))
      : [],
  }));
}

export function newQuestion(type: QuestionType, taken: ReadonlySet<string>): EditorQuestion {
  return {
    key: newKey(),
    id: idFromLabel('', taken),
    idEdited: false,
    label: '',
    type,
    required: false,
    personal: false,
    min: '',
    max: '',
    choices: isChoiceType(type) ? [newChoice(new Set()), newChoice(new Set(['choice']))] : [],
  };
}

export function newChoice(taken: ReadonlySet<string>): EditorChoice {
  return { key: newKey(), id: idFromLabel('', taken, 'choice'), idEdited: false, label: '' };
}

/** A number field's text as a number: "" -> none; anything else -> a number (NaN fails validation). */
function numberOrNone(text: string): number | undefined {
  return text.trim() === '' ? undefined : Number(text.trim());
}

/** What the editor holds, as a form definition (only the fields each type has). */
export function toDefinition(questions: EditorQuestion[]): FormDefinition {
  return {
    questions: questions.map((q) => {
      const base = {
        id: q.id,
        label: q.label,
        required: q.required,
        ...(q.personal ? { personal: true } : {}),
      };
      switch (q.type) {
        case 'number': {
          const min = numberOrNone(q.min);
          const max = numberOrNone(q.max);
          return { ...base, type: q.type, ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) };
        }
        case 'single_choice':
        case 'multiple_choice':
          return { ...base, type: q.type, choices: q.choices.map((c) => ({ id: c.id, label: c.label })) };
        default:
          return { ...base, type: q.type };
      }
    }) as Question[],
  };
}

export interface Issue {
  /** e.g. "questions.2.choices.1.id" */
  path: string;
  message: string;
}

/**
 * The same checks the API runs when saving and publishing: the shared Zod
 * schema, and question ids keeping their type across published versions.
 */
export function validate(
  questions: EditorQuestion[],
  versions: Pick<FormVersion, 'publishedAt' | 'schemaJson' | 'version'>[],
): { definition: FormDefinition | null; issues: Issue[] } {
  const parsed = formDefinitionSchema.safeParse(toDefinition(questions));
  if (!parsed.success) {
    return {
      definition: null,
      issues: parsed.error.issues.map((i) => ({ path: i.path.map(String).join('.'), message: i.message })),
    };
  }
  const published = versions
    .filter((v) => v.publishedAt !== null)
    .map((v) => ({ version: v.version, definition: v.schemaJson as FormDefinition }));
  const conflicts = checkVersionCompatibility(published, parsed.data);
  return { definition: conflicts.length ? null : parsed.data, issues: conflicts };
}

/** The API reports paths under "schemaJson."; the editor's are relative to the definition. */
export function editorPath(apiPath: string): string {
  return apiPath.replace(/^schemaJson\.?/, '');
}

/** Messages for one field (exact path), for showing next to it. */
export function messagesAt(issues: Issue[], path: string): string[] {
  return issues.filter((i) => i.path === path).map((i) => i.message);
}
