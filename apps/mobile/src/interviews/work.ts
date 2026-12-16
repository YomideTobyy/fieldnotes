import type { InterviewSummary } from './interview-store';
import type { FieldworkSummary } from './interviews-context';

// What on this phone still needs something, as a few numbers.

export interface Work {
  /** Finished, on its way to the server by itself. */
  waiting: number;
  /** Started, not finished. */
  unfinished: number;
  /** Refused by the server, or could not be sent. */
  attention: number;
  /** Everything the server does not have. */
  unsent: number;
}

export function workOn(lists: Pick<InterviewSummary, 'drafts' | 'rejected' | 'queued'>, f: FieldworkSummary): Work {
  const waiting = lists.queued + f.participantsWaiting + f.waiting + f.audioWaiting;
  const unfinished = lists.drafts.length + f.inProgress;
  const attention = lists.rejected.length + f.rejected + f.audioFailed;
  return { waiting, unfinished, attention, unsent: waiting + unfinished + attention };
}
