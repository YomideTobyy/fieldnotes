'use client';

import { useActionState } from 'react';
import { createFormAction, type FormState } from '../actions';
import { useT } from '../../../../../../i18n/client';

// A client component only so it can show the server's answer (errors) without
// a page reload; the form still posts to the server action.

export function NewFormForm({ projectId }: { projectId: string }) {
  const t = useT();
  const [state, action, pending] = useActionState<FormState, FormData>(createFormAction.bind(null, projectId), null);
  const issue = (path: string) => state?.issues.find((i) => i.path === path)?.message;

  return (
    <form action={action} className="card narrow">
      {state && (
        <p className="notice error" role="alert">
          {state.message}
        </p>
      )}
      <fieldset className="kind">
        <legend>{t('forms.whatKindForm')}</legend>
        <label className="inline">
          <input type="radio" name="kind" value="SURVEY" defaultChecked />{' '}{t('forms.surveyQuestionnaireQuestionsAnswersYou')}
        </label>
        <label className="inline">
          <input type="radio" name="kind" value="INTERVIEW_GUIDE" />{' '}{t('forms.interviewGuideOpenQuestionsYou')}
        </label>
      </fieldset>
      <label htmlFor="title">{t('forms.title')}</label>
      <input id="title" name="title" type="text" maxLength={200} required aria-invalid={Boolean(issue('title'))} />
      {issue('title') && <p className="field-error">{issue('title')}</p>}
      <label htmlFor="description">{t('forms.descriptionOptional')}</label>
      <textarea id="description" name="description" rows={3} maxLength={2000} />
      {issue('description') && <p className="field-error">{issue('description')}</p>}
      <button className="button" type="submit" disabled={pending}>
        {pending ? t('forms.creating') : t('forms.createForm')}
      </button>
    </form>
  );
}
