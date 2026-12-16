import type { PlatformAi } from '@fieldnotes/shared';
import { setPlatformAiAction } from '../app/(dashboard)/users/actions';
import { DailyLimitForm } from '../app/(dashboard)/users/daily-limit-form';
import { getT } from '../i18n/server';
import { ActionButton } from './action-button';

/**
 * "AI themes" on the Accounts page (Phase 10): the server's own switch, which
 * service and model it would use, and the daily limit. It says whether a key
 * is set, never what it is: the API doesn't send it.
 */
export async function PlatformAiPanel({ ai }: { ai: PlatformAi }) {
  const t = await getT();
  const on = ai.enabled && ai.keyConfigured;
  return (
    <details className="card" data-testid="ai-panel">
      <summary>{on ? t('aiPlatform.summaryOn', { provider: ai.providerName, model: ai.model }) : t('aiPlatform.summaryOff')}</summary>
      <p className="muted">{t('aiPlatform.intro')}</p>
      <dl className="facts">
        <dt>{t('aiPlatform.status')}</dt>
        <dd data-testid="ai-status">
          <span className={on ? 'badge live' : 'badge'}>{t(on ? 'aiPlatform.on' : 'aiPlatform.off')}</span>
        </dd>
        <dt>{t('aiPlatform.service')}</dt>
        <dd>{ai.providerName}</dd>
        <dt>{t('aiPlatform.model')}</dt>
        <dd>{ai.model}</dd>
        <dt>{t('aiPlatform.key')}</dt>
        <dd>{t(ai.keyConfigured ? 'aiPlatform.keySet' : 'aiPlatform.keyMissing')}</dd>
      </dl>
      {!ai.keyConfigured && (
        <p className="notice info" role="note" data-testid="ai-no-key">
          {t('aiPlatform.noKey', { variable: ai.keyVariable })}
        </p>
      )}
      <p>
        {ai.enabled ? (
          <ActionButton
            label={t('aiPlatform.turnOff')}
            busyLabel={t('aiPlatform.turningOff')}
            confirmText={t('aiPlatform.confirmOff')}
            secondary
            run={setPlatformAiAction.bind(null, false)}
          />
        ) : (
          <ActionButton
            label={t('aiPlatform.turnOn')}
            busyLabel={t('aiPlatform.turningOn')}
            disabled={!ai.keyConfigured}
            run={setPlatformAiAction.bind(null, true)}
          />
        )}
      </p>
      <DailyLimitForm dailyLimit={ai.dailyLimit} />
    </details>
  );
}
