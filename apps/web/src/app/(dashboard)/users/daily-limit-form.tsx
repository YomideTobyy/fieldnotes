'use client';

import { AI_DAILY_LIMIT_MAX, AI_DAILY_LIMIT_MIN } from '@fieldnotes/shared';
import { useActionState } from 'react';
import { useT } from '../../../i18n/client';
import { setDailyLimitAction, type UserFormState } from './actions';

/** How many analyses each project may start in 24 hours (they cost money). */
export function DailyLimitForm({ dailyLimit }: { dailyLimit: number }) {
  const t = useT();
  const [state, action, pending] = useActionState<UserFormState, FormData>(setDailyLimitAction, null);
  return (
    <form action={action}>
      <label htmlFor="daily-limit">{t('aiPlatform.dailyLimit')}</label>
      <div className="with-button">
        <input
          id="daily-limit"
          name="dailyLimit"
          type="number"
          min={AI_DAILY_LIMIT_MIN}
          max={AI_DAILY_LIMIT_MAX}
          step={1}
          required
          defaultValue={dailyLimit}
          key={dailyLimit}
        />
        <button className="button secondary" type="submit" disabled={pending}>
          {pending ? t('aiPlatform.saving') : t('aiPlatform.saveLimit')}
        </button>
      </div>
      <p className="hint">{t('aiPlatform.dailyLimitHint')}</p>
      {state && (
        <p className={`notice ${state.ok ? 'info' : 'error'}`} role={state.ok ? 'status' : 'alert'}>
          {state.ok ? state.message : (state.issues[0]?.message ?? state.message)}
        </p>
      )}
    </form>
  );
}
