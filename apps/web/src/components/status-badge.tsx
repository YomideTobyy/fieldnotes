import { STATUS } from '../i18n/labels';
import { getT } from '../i18n/server';
import type { Status } from '../lib/format';

const tone: Record<Status, string> = {
  QUEUED: 'badge',
  RUNNING: 'badge',
  SUCCEEDED: 'badge live',
  FAILED: 'badge failed',
  EXPIRED: 'badge',
};

export async function StatusBadge({ status }: { status: Status }) {
  const t = await getT();
  return <span className={tone[status]}>{t(STATUS[status])}</span>;
}
