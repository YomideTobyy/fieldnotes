import type { FormDefinition, QuestionType } from './form-definition.js';

export interface PublishedDefinition {
  version: number;
  definition: FormDefinition;
}

export interface CompatibilityIssue {
  /** Where in the new definition, e.g. "questions.3.type". */
  path: string;
  message: string;
}

/**
 * Checks that a new version keeps question ids stable: an id used by any
 * earlier published version must keep the same question type. Answers from all
 * versions are stored and exported under the question id, so reusing "q1" for a
 * number after it was a single choice would mix two kinds of data in one column.
 *
 * Returns an empty array when the new definition is compatible.
 *
 * This can only catch a changed type. Reusing an id for a different meaning
 * with the same type (e.g. "Age of head" -> "Age of youngest child") cannot be
 * detected automatically: use a new id for a new question.
 */
export function checkVersionCompatibility(
  published: readonly PublishedDefinition[],
  next: FormDefinition,
): CompatibilityIssue[] {
  // The most recent published type of each question id.
  const knownTypes = new Map<string, { type: QuestionType; version: number }>();
  for (const { version, definition } of [...published].sort((a, b) => a.version - b.version)) {
    for (const question of definition.questions) {
      knownTypes.set(question.id, { type: question.type, version });
    }
  }

  const issues: CompatibilityIssue[] = [];
  next.questions.forEach((question, index) => {
    const known = knownTypes.get(question.id);
    if (known && known.type !== question.type) {
      issues.push({
        path: `questions.${index}.type`,
        message:
          `Question id "${question.id}" was a ${known.type} question in version ` +
          `${known.version}, so it cannot become ${question.type}. ` +
          'Keep the type, or use a new id for a new question.',
      });
    }
  });
  return issues;
}
