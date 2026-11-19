import { z } from 'zod';
import { formDefinitionSchema } from './form-definition.js';
import { isBlank, isStorableText } from './text.js';

// Request and response shapes for the admin forms API.

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

/** POST /forms */
export const createFormSchema = z.strictObject({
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
