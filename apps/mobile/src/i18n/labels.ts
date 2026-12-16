import type { ProjectRole, QuestionType } from '@fieldnotes/shared';
import type { Interview } from '../interviews/interview-store';
import type { Participant } from '../participants/participant-store';
import type { RecordedInterview } from '../participants/recorded-interview-store';
import type { Key } from './translate';

// Which message shows each fixed value.

export const ROLE: Record<ProjectRole, Key> = { OWNER: 'labels.researchLead', COLLECTOR: 'labels.fieldWorker' };

export const QUESTION_TYPE: Record<QuestionType, Key> = {
  short_text: 'labels.shortText',
  long_text: 'labels.longText',
  number: 'labels.number',
  single_choice: 'labels.singleChoice',
  multiple_choice: 'labels.multipleChoice',
  date: 'labels.date',
  yes_no: 'labels.yesNo',
};

/** How sending stands. */
export const PARTICIPANT_STATUS: Record<Participant['status'], Key> = {
  queued: 'labels.waitingToSend',
  sent: 'labels.sent',
  rejected: 'labels.notAccepted',
};
export const SURVEY_STATUS: Record<Interview['status'], Key> = {
  draft: 'labels.notFinished',
  queued: 'labels.waitingToSend',
  sent: 'labels.sent',
  rejected: 'labels.needsFixing',
};
export const RECORDED_STATUS: Record<RecordedInterview['status'], Key> = {
  recording: 'labels.inProgress',
  queued: 'labels.waitingToSend',
  sent: 'labels.sent',
  rejected: 'labels.notAccepted',
};
