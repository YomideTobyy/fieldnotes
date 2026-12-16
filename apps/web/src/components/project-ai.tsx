import type { ProjectAi } from '@fieldnotes/shared';
import Link from 'next/link';
import { aiBlockText } from '../i18n/labels';
import { getT } from '../i18n/server';

// A project's AI switch (Phase 10), as its members see it.

/** On or off, the service, and how much of the daily limit is used. */
export async function ProjectAiStatus({ ai }: { ai: ProjectAi }) {
  const t = await getT();
  return (
    <p data-testid="project-ai-status">
      <span className={ai.enabled ? 'badge live' : 'badge'}>{t(ai.enabled ? 'aiSwitch.statusOn' : 'aiSwitch.statusOff')}</span>{' '}
      <span className="muted">
        {t('aiSwitch.service', { provider: ai.providerName, model: ai.model })}
        {ai.enabled && ` ${t('aiSwitch.used', { used: ai.usedToday, limit: ai.dailyLimit })}`}
      </span>
    </p>
  );
}

/** Why an analysis can't start now; nothing when it can. */
export async function AiBlockedNotice({ ai, settingsPath }: { ai: ProjectAi; settingsPath: string }) {
  const t = await getT();
  if (!ai.block) return null;
  return (
    <p className="notice info" role="note" data-testid="ai-blocked">
      {aiBlockText(ai.block, ai, t, (text) => (
        <Link href={settingsPath}>{text}</Link>
      ))}{' '}
      {t('aiSwitch.resultsStay')}
    </p>
  );
}

/** Who turned it on or off, when, for which service, and what they confirmed: for every member. */
export async function ProjectAiRecord({ ai }: { ai: ProjectAi }) {
  const t = await getT();
  return (
    <>
      <h4>{t('aiSwitch.record')}</h4>
      <p className="muted">{t('aiSwitch.recordIntro')}</p>
      {ai.record.length === 0 ? (
        <p className="muted">{t('aiSwitch.noRecord')}</p>
      ) : (
        <table data-testid="ai-record">
          <thead>
            <tr>
              <th scope="col">{t('aiSwitch.when')}</th>
              <th scope="col">{t('aiSwitch.what')}</th>
              <th scope="col">{t('aiSwitch.by')}</th>
              <th scope="col">{t('aiSwitch.confirmed')}</th>
            </tr>
          </thead>
          <tbody>
            {ai.record.map((entry) => (
              <tr key={entry.id}>
                <td>{t.when(entry.at)}</td>
                <td>{entry.enabled ? t('aiSwitch.turnedOn', { provider: entry.providerName }) : t('aiSwitch.turnedOff')}</td>
                <td>{entry.by.name}</td>
                <td className="small-text">{entry.statement ?? '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
