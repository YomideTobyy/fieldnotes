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
import { useT } from '../../../../../../i18n/client';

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
  const t = useT();
  const types = kind === 'INTERVIEW_GUIDE' ? QUESTION_TYPES.filter((type) => type === 'long_text') : QUESTION_TYPES;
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
      setNotice({ kind: 'error', text: t('formEditor.pleaseFixProblemsMarkedBelow', { count: result.issues.length }) });
    }
    return result;
  }

  function save(thenPublish: boolean) {
    const { definition } = checked();
    if (!definition) return;
    if (
      thenPublish &&
      !window.confirm(
        t('formEditor.publishVersionVersionFieldWorkers', { version }),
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
        setNotice({ kind: 'info', text: t('formEditor.draftSaved') });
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
      setNotice({ kind: 'info', text: t('formEditor.versionVersionPublished', { version }) });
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

      {questions.length === 0 && <p className="muted">{t('formEditor.noQuestionsYetAddFirst')}</p>}

      {questions.map((q, index) => {
        const path = `questions.${index}`;
        const lockedType = locks.questionTypes.get(q.id);
        const idLocked = lockedType !== undefined;
        const field = (name: string) => `${q.key}-${name}`;
        return (
          <fieldset key={q.key} className="card question" data-testid="question">
            <legend>{t('formEditor.questionValue', { value: index + 1 })}</legend>

            <label htmlFor={field('label')}>{t('formEditor.questionText')}</label>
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
                <label htmlFor={field('type')}>{t('formEditor.answerType')}</label>
                <select
                  id={field('type')}
                  value={q.type}
                  disabled={idLocked}
                  onChange={(e) => updateQuestion(q.key, { type: e.target.value as QuestionType })}
                >
                  {types.map((type) => (
                    <option key={type} value={type}>
                      {typeLabel(type, t)}
                    </option>
                  ))}
                </select>
                {idLocked && (
                  <p className="hint">{t('formEditor.fixedAnswersWereAlreadyCollected', { lockedType: typeLabel(lockedType, t) })}</p>
                )}
                <Errors messages={messagesAt(issues, `${path}.type`)} />
              </div>
              <div>
                <label htmlFor={field('id')}>{t('formEditor.questionId')}</label>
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
                  {idLocked ? t('formEditor.fixedAnswersStoredUnderThis') : t('formEditor.storedEveryAnswerMadeFrom')}
                </p>
                <Errors messages={messagesAt(issues, `${path}.id`)} />
              </div>
            </div>

            <div className="checks">
              <label className="check">
                <input type="checkbox" checked={q.required} onChange={(e) => updateQuestion(q.key, { required: e.target.checked })} />
                {t('formEditor.required')}
              </label>
              <label className="check">
                <input type="checkbox" checked={q.personal} onChange={(e) => updateQuestion(q.key, { personal: e.target.checked })} />
                {t('formEditor.personalIdentifiesRespondentNeverSent')}
              </label>
            </div>

            {q.type === 'number' && (
              <div className="row">
                <div>
                  <label htmlFor={field('min')}>{t('formEditor.smallestAllowedOptional')}</label>
                  <input id={field('min')} type="text" inputMode="decimal" value={q.min} onChange={(e) => updateQuestion(q.key, { min: e.target.value })} />
                  <Errors messages={messagesAt(issues, `${path}.min`)} />
                </div>
                <div>
                  <label htmlFor={field('max')}>{t('formEditor.largestAllowedOptional')}</label>
                  <input id={field('max')} type="text" inputMode="decimal" value={q.max} onChange={(e) => updateQuestion(q.key, { max: e.target.value })} />
                  <Errors messages={messagesAt(issues, `${path}.max`)} />
                </div>
              </div>
            )}

            {isChoiceType(q.type) && (
              <div className="choices">
                <p className="label-like">{t('formEditor.choices')}</p>
                <Errors messages={messagesAt(issues, `${path}.choices`)} />
                {q.choices.map((c, ci) => {
                  const choiceLocked = locks.choices.has(`${q.id}/${c.id}`);
                  const cpath = `${path}.choices.${ci}`;
                  return (
                    <div key={c.key} className="choice">
                      <input
                        aria-label={t('formEditor.choiceValueText', { value: ci + 1 })}
                        type="text"
                        value={c.label}
                        maxLength={500}
                        placeholder={t('formEditor.choiceValue', { value: ci + 1 })}
                        onChange={(e) => updateChoice(q.key, c.key, { label: e.target.value })}
                      />
                      <input
                        aria-label={t('formEditor.choiceValueId', { value: ci + 1 })}
                        className="choice-id"
                        type="text"
                        value={c.id}
                        readOnly={choiceLocked}
                        maxLength={64}
                        title={choiceLocked ? t('formEditor.fixedAnswersStoredUnderThis') : t('formEditor.storedEveryAnswer')}
                        onChange={(e) => updateChoice(q.key, c.key, { id: e.target.value.trim().toLowerCase(), idEdited: true })}
                      />
                      <button type="button" className="icon" aria-label={t('formEditor.moveChoiceValueUp', { value: ci + 1 })} onClick={() => change((qs) => qs.map((o) => (o.key === q.key ? { ...o, choices: move(o.choices, ci, -1) } : o)))}>
                        ↑
                      </button>
                      <button type="button" className="icon" aria-label={t('formEditor.moveChoiceValueDown', { value: ci + 1 })} onClick={() => change((qs) => qs.map((o) => (o.key === q.key ? { ...o, choices: move(o.choices, ci, 1) } : o)))}>
                        ↓
                      </button>
                      <button type="button" className="icon" aria-label={t('formEditor.removeChoiceValue', { value: ci + 1 })} onClick={() => change((qs) => qs.map((o) => (o.key === q.key ? { ...o, choices: o.choices.filter((x) => x.key !== c.key) } : o)))}>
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
                  {t('formEditor.addChoice')}
                </button>
              </div>
            )}

            <div className="question-actions">
              <button type="button" className="icon" aria-label={t('formEditor.moveQuestionValueUp', { value: index + 1 })} disabled={index === 0} onClick={() => change((qs) => move(qs, index, -1))}>
                ↑
              </button>
              <button type="button" className="icon" aria-label={t('formEditor.moveQuestionValueDown', { value: index + 1 })} disabled={index === questions.length - 1} onClick={() => change((qs) => move(qs, index, 1))}>
                ↓
              </button>
              <button type="button" className="button secondary small" onClick={() => change((qs) => qs.filter((x) => x.key !== q.key))}>
                {t('formEditor.removeQuestion')}
              </button>
            </div>
          </fieldset>
        );
      })}

      <div className="toolbar">
        <label htmlFor="new-question-type" className="inline">
          {t('formEditor.newQuestion')}
        </label>
        <select id="new-question-type" value={newType} onChange={(e) => setNewType(e.target.value as QuestionType)}>
          {types.map((type) => (
            <option key={type} value={type}>
              {typeLabel(type, t)}
            </option>
          ))}
        </select>
        <button type="button" className="button secondary" onClick={() => change((qs) => [...qs, newQuestion(newType, new Set(qs.map((x) => x.id)))])}>
          {t('formEditor.addQuestion')}
        </button>
      </div>

      <div className="toolbar sticky">
        <button type="button" className="button secondary" disabled={pending} onClick={() => save(false)}>
          {pending ? t('formEditor.working') : t('formEditor.saveDraft')}
        </button>
        <button type="button" className="button" disabled={pending} onClick={() => save(true)}>
          {t('formEditor.publishVVersion', { version })}
        </button>
        {dirty && <span className="muted">{t('formEditor.unsavedChanges')}</span>}
      </div>
    </div>
  );
}
