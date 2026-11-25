'use client';

import { useActionState } from 'react';
import { setPrefixAction, type ProjectFormState } from '../../actions';

/**
 * A member's participant prefix: their participants are numbered PREFIX-001,
 * PREFIX-002... on their phone. Unique in the project (the API refuses a clash).
 */
export function PrefixForm({ projectId, userId, name, prefix }: { projectId: string; userId: string; name: string; prefix: string | null }) {
  const [state, action, pending] = useActionState<ProjectFormState, FormData>(setPrefixAction.bind(null, projectId, userId), null);
  return (
    <form action={action} className="prefix-form">
      <input
        name="prefix"
        defaultValue={prefix ?? ''}
        maxLength={6}
        placeholder="e.g. TO"
        aria-label={`Participant prefix for ${name}`}
        autoComplete="off"
      />
      <button className="button secondary" type="submit" disabled={pending}>
        {pending ? 'Saving...' : 'Save'}
      </button>
      {state && (
        <span className={`notice ${state.ok ? 'info' : 'error'} inline-notice`} role={state.ok ? 'status' : 'alert'}>
          {state.message}
        </span>
      )}
    </form>
  );
}
