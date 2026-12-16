'use client';

import { aiConsentStatement, type ProjectAi } from '@fieldnotes/shared';
import { useActionState } from 'react';
import { ActionButton } from '../../../../../components/action-button';
import { useT } from '../../../../../i18n/client';
import { aiBlockText } from '../../../../../i18n/labels';
import { turnOffProjectAiAction, turnOnProjectAiAction, type ProjectFormState } from '../../actions';

/**
 * A research lead's switch for the project. Turning it on needs the tick; the
 * sentence is shown exactly as it is kept in the record (so in English).
 */
export function AiSwitch({ projectId, ai }: { projectId: string; ai: ProjectAi }) {
  const t = useT();
  const [state, action, pending] = useActionState<ProjectFormState, FormData>(
    turnOnProjectAiAction.bind(null, projectId, ai.provider),
    null,
  );
  // "On", but for a service the server no longer uses: it has to be confirmed again.
  const on = ai.enabled && ai.block !== 'provider_changed';

  return (
    <>
      {ai.enabled && (
        <p>
          <ActionButton
            label={t('aiSwitch.turnOff')}
            busyLabel={t('aiSwitch.turningOff')}
            confirmText={t('aiSwitch.confirmOff')}
            secondary
            run={turnOffProjectAiAction.bind(null, projectId)}
          />
        </p>
      )}
      {!on && !ai.serverReady && ai.block && (
        <p className="notice info" role="note" data-testid="ai-cannot-turn-on">
          {t('aiSwitch.cannotTurnOn', { reason: t(ai.block === 'no_key' ? 'aiSwitch.noKey' : 'aiSwitch.platformOff') })}
        </p>
      )}
      {!on && ai.serverReady && (
        <form action={action}>
          {ai.block === 'provider_changed' && (
            <p className="notice info" role="note">
              {aiBlockText('provider_changed', ai, t, (text) => text)}
            </p>
          )}
          {state && !state.ok && (
            <p className="notice error" role="alert">
              {state.message}
            </p>
          )}
          <label className="check">
            <input type="checkbox" name="confirmed" value="yes" required />
            <span data-testid="ai-statement">{aiConsentStatement(ai.providerName)}</span>
          </label>
          <button className="button" type="submit" disabled={pending}>
            {pending ? t('aiSwitch.turningOn') : t('aiSwitch.turnOn')}
          </button>
        </form>
      )}
    </>
  );
}
