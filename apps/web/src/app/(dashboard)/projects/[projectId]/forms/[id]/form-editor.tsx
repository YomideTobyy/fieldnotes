'use client';

import type { FormKind, FormVersion, QuestionType, StoredFormDefinition } from '@fieldnotes/shared';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, useTransition } from 'react';
import {
  fromDefinition,
  idFromLabel,
  isChoiceType,
  locksFrom,
  messagesAt,
  newChoice,
  newQuestion,
  QUESTION_TYPES,
  typeLabel,
  validate,
  type EditorChoice,
  type EditorQuestion,
  type Issue,
} from '../../../../../../lib/form-editing';
import { publishAction, saveDraftAction } from '../actions';

// The draft editor. It runs in the browser (it is interactive), checks the
// draft with the same rules as the API, and saves through server actions.

interface Props {
  projectId: string;
  /** Interview guides hold open questions only (answered in a recorded interview). */
  kind: FormKind;
  formId: string;
  version: number;
  initial: StoredFormDefinition;
  versions: FormVersion[];
}

type Notice = { kind: 'error' | 'info'; text: string } | null;

function move<T>(items: T[], index: number, delta: number): T[] {
  const target = index + delta;
  if (target < 0 || target >= items.length) return items;
  const copy = [...items];
  [copy[index], copy[target]] = [copy[target]!, copy[index]!];
  return copy;
}

function Errors({ messages }: { messages: string[] }) {
  return messages.length ? (
    <ul className="field-error">
      {messages.map((m) => (
        <li key={m}>{m}</li>
      ))}
    </ul>
  ) : null;
}

export function FormEditor({ projectId, kind, formId, version, initial, versions }: Props) {
  const types = kind === 'INTERVIEW_GUIDE' ? QUESTION_TYPES.filter((t) => t.type === 'long_text') : QUESTION_TYPES;
  const router = useRouter();
  const locks = useMemo(() => locksFrom(versions), [versions]);
  const [questions, setQuestions] = useState<EditorQuestion[]>(() => fromDefinition(initial));
  const [issues, setIssues] = useState<Issue[]>([]);
  const [notice, setNotice] = useState<Notice>(null);
  const [dirty, setDirty] = useState(false);
  const [newType, setNewType] = useState<QuestionType>(kind === 'INTERVIEW_GUIDE' ? 'long_text' : 'short_text');
  const [pending, startTransition] = useTransition();

  // Warn before leaving the page with unsaved changes.
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const change = (next: (qs: EditorQuestion[]) => EditorQuestion[]) => {
    setQuestions(next);
    setDirty(true);
    setNotice(null);
  };

  const otherIds = (qs: EditorQuestion[], key: string) => new Set(qs.filter((q) => q.key !== key).map((q) => q.id));

  function updateQuestion(key: string, patch: Partial<EditorQuestion>) {
    change((qs) =>
      qs.map((q) => {
        if (q.key !== key) return q;
        const next = { ...q, ...patch };
        // A new question's id follows its label until edited by hand.
        if (patch.label !== undefined && !q.idEdited && !locks.questionTypes.has(q.id)) {
          next.id = idFromLabel(patch.label, otherIds(qs, key));
        }
        if (patch.type && isChoiceType(patch.type) && next.choices.length === 0) {
          const first = newChoice(new Set());
          next.choices = [first, newChoice(new Set([first.id]))];
        }
        return next;
      }),
    );
  }

  function updateChoice(questionKey: string, choiceKey: string, patch: Partial<EditorChoice>) {
    change((qs) =>
      qs.map((q) => {
        if (q.key !== questionKey) return q;
        return {
          ...q,
          choices: q.choices.map((c) => {
            if (c.key !== choiceKey) return c;
            const next = { ...c, ...patch };
            if (patch.label !== undefined && !c.idEdited && !locks.choices.has(`${q.id}/${c.id}`)) {
              const taken = new Set(q.choices.filter((o) => o.key !== choiceKey).map((o) => o.id));
              next.id = idFromLabel(patch.label, taken, 'choice');
            }
            return next;
          }),
        };
      }),
    );
  }

  function checked(): ReturnType<typeof validate> {
    const result = validate(questions, versions);
    setIssues(result.issues);
    if (!result.definition) {
      setNotice({ kind: 'error', text: `Please fix the ${result.issues.length === 1 ? 'problem' : 'problems'} marked below.` });
    }
    return result;
  }

  function save(thenPublish: boolean) {
    const { definition } = checked();
    if (!definition) return;
    if (
      thenPublish &&
      !window.confirm(
        `Publish version ${version}? Field workers will download it, and it can never be changed afterwards (changes go into a new draft).`,
      )
    ) {
      return;
    }
    startTransition(async () => {
      const saved = await saveDraftAction(projectId, formId, version, definition);
      if (!saved.ok) {
        if ('message' in saved) {
          setIssues(saved.issues);
          setNotice({ kind: 'error', text: saved.message });
        }
        return;
      }
      setDirty(false);
      if (!thenPublish) {
        setNotice({ kind: 'info', text: 'Draft saved.' });
        return;
      }
      const published = await publishAction(projectId, formId, version);
      if (!published.ok) {
        if ('message' in published) {
          setIssues(published.issues);
          setNotice({ kind: 'error', text: published.message });
        }
        return;
      }
      setNotice({ kind: 'info', text: `Version ${version} is published.` });
      router.refresh();
    });
  }

  const generalMessages = [...messagesAt(issues, ''), ...messagesAt(issues, 'questions')];

  return (
    <div className="editor">
      {notice && (
        <p className={`notice ${notice.kind}`} role={notice.kind === 'error' ? 'alert' : 'status'}>
          {notice.text}
        </p>
      )}
      <Errors messages={generalMessages} />

      {questions.length === 0 && <p className="muted">No questions yet. Add the first one below.</p>}

      {questions.map((q, index) => {
        const path = `questions.${index}`;
        const lockedType = locks.questionTypes.get(q.id);
        const idLocked = lockedType !== undefined;
        const field = (name: string) => `${q.key}-${name}`;
        return (
          <fieldset key={q.key} className="card question" data-testid="question">
            <legend>{`Question ${index + 1}`}</legend>

            <label htmlFor={field('label')}>Question text</label>
            <input
              id={field('label')}
              type="text"
              value={q.label}
              maxLength={500}
              onChange={(e) => updateQuestion(q.key, { label: e.target.value })}
              aria-invalid={messagesAt(issues, `${path}.label`).length > 0}
            />
            <Errors messages={messagesAt(issues, `${path}.label`)} />

            <div className="row">
              <div>
                <label htmlFor={field('type')}>Answer type</label>
                <select
                  id={field('type')}
                  value={q.type}
                  disabled={idLocked}
                  onChange={(e) => updateQuestion(q.key, { type: e.target.value as QuestionType })}
                >
                  {types.map((t) => (
                    <option key={t.type} value={t.type}>
                      {t.label}
                    </option>
                  ))}
                </select>
                {idLocked && (
                  <p className="hint">{`Fixed: answers were already collected as ${typeLabel(lockedType)}.`}</p>
                )}
                <Errors messages={messagesAt(issues, `${path}.type`)} />
              </div>
              <div>
                <label htmlFor={field('id')}>Question id</label>
                <input
                  id={field('id')}
                  type="text"
                  value={q.id}
                  readOnly={idLocked}
                  maxLength={64}
                  onChange={(e) => updateQuestion(q.key, { id: e.target.value.trim().toLowerCase(), idEdited: true })}
                  aria-invalid={messagesAt(issues, `${path}.id`).length > 0}
                />
                <p className="hint">
                  {idLocked ? 'Fixed: answers are stored under this id.' : 'Stored with every answer. Made from the text.'}
                </p>
                <Errors messages={messagesAt(issues, `${path}.id`)} />
              </div>
            </div>

            <div className="checks">
              <label className="check">
                <input type="checkbox" checked={q.required} onChange={(e) => updateQuestion(q.key, { required: e.target.checked })} />
                Required
              </label>
              <label className="check">
                <input type="checkbox" checked={q.personal} onChange={(e) => updateQuestion(q.key, { personal: e.target.checked })} />
                Personal (identifies the respondent: never sent for AI analysis)
              </label>
            </div>

            {q.type === 'number' && (
              <div className="row">
                <div>
                  <label htmlFor={field('min')}>Smallest allowed (optional)</label>
                  <input id={field('min')} type="text" inputMode="decimal" value={q.min} onChange={(e) => updateQuestion(q.key, { min: e.target.value })} />
                  <Errors messages={messagesAt(issues, `${path}.min`)} />
                </div>
                <div>
                  <label htmlFor={field('max')}>Largest allowed (optional)</label>
                  <input id={field('max')} type="text" inputMode="decimal" value={q.max} onChange={(e) => updateQuestion(q.key, { max: e.target.value })} />
                  <Errors messages={messagesAt(issues, `${path}.max`)} />
                </div>
              </div>
            )}

            {isChoiceType(q.type) && (
              <div className="choices">
                <p className="label-like">Choices</p>
                <Errors messages={messagesAt(issues, `${path}.choices`)} />
                {q.choices.map((c, ci) => {
                  const choiceLocked = locks.choices.has(`${q.id}/${c.id}`);
                  const cpath = `${path}.choices.${ci}`;
                  return (
                    <div key={c.key} className="choice">
                      <input
                        aria-label={`Choice ${ci + 1} text`}
                        type="text"
                        value={c.label}
                        maxLength={500}
                        placeholder={`Choice ${ci + 1}`}
                        onChange={(e) => updateChoice(q.key, c.key, { label: e.target.value })}
                      />
                      <input
                        aria-label={`Choice ${ci + 1} id`}
                        className="choice-id"
                        type="text"
                        value={c.id}
                        readOnly={choiceLocked}
                        maxLength={64}
                        title={choiceLocked ? 'Fixed: answers are stored under this id.' : 'Stored with every answer.'}
                        onChange={(e) => updateChoice(q.key, c.key, { id: e.target.value.trim().toLowerCase(), idEdited: true })}
                      />
                      <button type="button" className="icon" aria-label={`Move choice ${ci + 1} up`} onClick={() => change((qs) => qs.map((o) => (o.key === q.key ? { ...o, choices: move(o.choices, ci, -1) } : o)))}>
                        ↑
                      </button>
                      <button type="button" className="icon" aria-label={`Move choice ${ci + 1} down`} onClick={() => change((qs) => qs.map((o) => (o.key === q.key ? { ...o, choices: move(o.choices, ci, 1) } : o)))}>
                        ↓
                      </button>
                      <button type="button" className="icon" aria-label={`Remove choice ${ci + 1}`} onClick={() => change((qs) => qs.map((o) => (o.key === q.key ? { ...o, choices: o.choices.filter((x) => x.key !== c.key) } : o)))}>
                        ✕
                      </button>
                      <Errors messages={[...messagesAt(issues, `${cpath}.label`), ...messagesAt(issues, `${cpath}.id`)]} />
                    </div>
                  );
                })}
                <button
                  type="button"
                  className="button secondary small"
                  onClick={() =>
                    change((qs) => qs.map((o) => (o.key === q.key ? { ...o, choices: [...o.choices, newChoice(new Set(o.choices.map((x) => x.id)))] } : o)))
                  }
                >
                  Add choice
                </button>
              </div>
            )}

            <div className="question-actions">
              <button type="button" className="icon" aria-label={`Move question ${index + 1} up`} disabled={index === 0} onClick={() => change((qs) => move(qs, index, -1))}>
                ↑
              </button>
              <button type="button" className="icon" aria-label={`Move question ${index + 1} down`} disabled={index === questions.length - 1} onClick={() => change((qs) => move(qs, index, 1))}>
                ↓
              </button>
              <button type="button" className="button secondary small" onClick={() => change((qs) => qs.filter((x) => x.key !== q.key))}>
                Remove question
              </button>
            </div>
          </fieldset>
        );
      })}

      <div className="toolbar">
        <label htmlFor="new-question-type" className="inline">
          New question:
        </label>
        <select id="new-question-type" value={newType} onChange={(e) => setNewType(e.target.value as QuestionType)}>
          {types.map((t) => (
            <option key={t.type} value={t.type}>
              {t.label}
            </option>
          ))}
        </select>
        <button type="button" className="button secondary" onClick={() => change((qs) => [...qs, newQuestion(newType, new Set(qs.map((x) => x.id)))])}>
          Add question
        </button>
      </div>

      <div className="toolbar sticky">
        <button type="button" className="button secondary" disabled={pending} onClick={() => save(false)}>
          {pending ? 'Working...' : 'Save draft'}
        </button>
        <button type="button" className="button" disabled={pending} onClick={() => save(true)}>
          {`Publish v${version}`}
        </button>
        {dirty && <span className="muted">Unsaved changes</span>}
      </div>
    </div>
  );
}
