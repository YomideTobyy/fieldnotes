import { t } from '../i18n';
import type { FormsStatus } from './forms-context';

/** How the forms on this phone stand, in a sentence or two. */
export function formsText(status: FormsStatus, syncedAt: string | null): string {
  const since = syncedAt ? t('sync.formsFrom', { when: t.when(syncedAt) }) : t('sync.noFormsYet');
  switch (status.kind) {
    case 'updating':
      return t('sync.formsChecking');
    case 'updated':
      if (status.added > 0) return t('sync.formsNew', { count: status.added });
      return syncedAt ? t('sync.formsUpToDateSince', { when: t.when(syncedAt) }) : t('sync.formsUpToDate');
    case 'offline':
      return t('sync.formsOffline', { since });
    case 'error':
      return t('sync.formsError', { message: status.message, since });
    default:
      return since;
  }
}
