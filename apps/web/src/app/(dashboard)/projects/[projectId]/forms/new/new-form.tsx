'use client';

import { useActionState } from 'react';
import { createFormAction, type FormState } from '../actions';

// A client component only so it can show the server's answer (errors) without
// a page reload; the form still posts to the server action.

export function NewFormForm({ projectId }: { projectId: string }) {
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
        <legend>What kind of form?</legend>
        <label className="inline">
          <input type="radio" name="kind" value="SURVEY" defaultChecked /> Survey questionnaire: questions with answers
          you fill in (numbers, choices, dates, short text)
        </label>
        <label className="inline">
          <input type="radio" name="kind" value="INTERVIEW_GUIDE" /> Interview guide: open questions you ask in a
          recorded interview, with your notes and follow-ups
        </label>
      </fieldset>
      <label htmlFor="title">Title</label>
      <input id="title" name="title" type="text" maxLength={200} required aria-invalid={Boolean(issue('title'))} />
      {issue('title') && <p className="field-error">{issue('title')}</p>}
      <label htmlFor="description">Description (optional)</label>
      <textarea id="description" name="description" rows={3} maxLength={2000} />
      {issue('description') && <p className="field-error">{issue('description')}</p>}
      <button className="button" type="submit" disabled={pending}>
        {pending ? 'Creating...' : 'Create form'}
      </button>
    </form>
  );
}
