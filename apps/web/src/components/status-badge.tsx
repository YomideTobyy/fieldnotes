import { STATUS_LABELS, type Status } from '../lib/format';

const tone: Record<Status, string> = {
  QUEUED: 'badge',
  RUNNING: 'badge',
  SUCCEEDED: 'badge live',
  FAILED: 'badge failed',
  EXPIRED: 'badge',
};

export function StatusBadge({ status }: { status: Status }) {
  return <span className={tone[status]}>{STATUS_LABELS[status]}</span>;
}
