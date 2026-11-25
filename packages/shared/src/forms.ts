import { z } from 'zod';
import { formDefinitionSchema, type FormDefinition } from './form-definition.js';
import { isBlank, isStorableText } from './text.js';

// Request and response shapes for the admin forms API.

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

/**
 * What a form is for (Phase 6): a survey questionnaire (typed answers) or an
 * interview guide (open questions, answered in recorded interviews). Chosen
 * when the form is created; it never changes.
 */
export const FORM_KINDS = ['SURVEY', 'INTERVIEW_GUIDE'] as const;
export const formKindSchema = z.enum(FORM_KINDS);
export type FormKind = z.infer<typeof formKindSchema>;
export const FORM_KIND_LABELS: Record<FormKind, string> = {
  SURVEY: 'Survey questionnaire',
  INTERVIEW_GUIDE: 'Interview guide',
};

/**
 * An interview guide holds open questions only: they are answered by talking
 * (recorded), not by picking or typing a value. Returns the problems, one per
 * question that isn't open ("long text"), or [] when the guide is fine.
 */
export function interviewGuideProblems(definition: FormDefinition): { path: string; message: string }[] {
  return definition.questions.flatMap((question, index) =>
    question.type === 'long_text'
      ? []
      : [{ path: `questions.${index}.type`, message: 'An interview guide has open questions only (type "long text")' }],
  );
}

/** POST /projects/:projectId/forms */
export const createFormSchema = z.strictObject({
  /** Survey questionnaire (the default) or interview guide. */
  kind: formKindSchema.default('SURVEY'),
  title: z
    .string()
    .trim()
    .max(200)
    .refine((title) => !isBlank(title), 'Required')
    .refine(isStorableText, 'Contains characters that cannot be stored'),
  description: z
    .string()
    .trim()
    .max(2000)
    .refine(isStorableText, 'Contains characters that cannot be stored')
    // An empty description is stored as "no description".
    .transform((text) => (isBlank(text) ? null : text))
    .nullish()
    .transform((text) => text ?? null),
});
/** What a client sends. */
export type CreateFormRequest = z.input<typeof createFormSchema>;
/** What the API works with after validation (trimmed, description null when empty). */
export type CreateFormInput = z.output<typeof createFormSchema>;

/** PUT /forms/:id/versions/:version — replaces the draft's form definition. */
export const updateFormVersionSchema = z.strictObject({
  schemaJson: formDefinitionSchema,
});
export type UpdateFormVersionRequest = z.input<typeof updateFormVersionSchema>;
export type UpdateFormVersionInput = z.output<typeof updateFormVersionSchema>;

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------

/** What a new form's first draft contains: no questions yet. It cannot be published. */
export const EMPTY_FORM_DEFINITION = { questions: [] } as const;

/** A stored definition: a valid form, or the empty starting point of a new form. */
export const storedFormDefinitionSchema = z.union([
  formDefinitionSchema,
  z.strictObject({ questions: z.tuple([]) }),
]);
export type StoredFormDefinition = z.infer<typeof storedFormDefinitionSchema>;

export const formVersionSchema = z.object({
  id: z.uuid(),
  version: z.number().int().positive(),
  schemaJson: storedFormDefinitionSchema,
  /** null while the version is a draft. */
  publishedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
export type FormVersion = z.infer<typeof formVersionSchema>;

const formFields = {
  id: z.uuid(),
  kind: formKindSchema,
  title: z.string(),
  description: z.string().nullable(),
  createdById: z.uuid(),
  createdAt: z.iso.datetime(),
};

/** GET /forms/:id and POST /forms: a form with every version, oldest first. */
export const formDetailSchema = z.object({
  ...formFields,
  versions: z.array(formVersionSchema),
});
export type FormDetail = z.infer<typeof formDetailSchema>;

/** One entry of GET /forms. */
export const formSummarySchema = z.object({
  ...formFields,
  /** null only if every version was removed outside the API. */
  latestVersion: z
    .object({
      version: z.number().int().positive(),
      isPublished: z.boolean(),
      publishedAt: z.iso.datetime().nullable(),
    })
    .nullable(),
});
export type FormSummary = z.infer<typeof formSummarySchema>;
