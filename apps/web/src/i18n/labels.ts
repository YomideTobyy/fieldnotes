import type { AiBlock, AnalysisScope, EmailChangeRecordEntry, FormKind, PasswordResetMethod, ProjectAi, ProjectRole, QuestionType, RedactionPreview } from '@fieldnotes/shared';
import type { ReactNode } from 'react';
import type { Status } from '../lib/format';
import type { Key, T } from './translate';

// Which message shows each fixed value that comes from the API.

export const ROLE: Record<ProjectRole, Key> = { OWNER: 'labels.researchLead', COLLECTOR: 'labels.fieldWorker' };

export const FORM_KIND: Record<FormKind, Key> = { SURVEY: 'labels.surveyQuestionnaire', INTERVIEW_GUIDE: 'labels.interviewGuide' };

export const STATUS: Record<Status, Key> = {
  QUEUED: 'labels.waiting',
  RUNNING: 'labels.working',
  SUCCEEDED: 'labels.ready',
  FAILED: 'labels.failed',
  EXPIRED: 'labels.expired',
};

export const SCOPE: Record<AnalysisScope, Key> = {
  SURVEY_QUESTION: 'labels.scopeSurveyQuestion',
  INTERVIEW_QUESTION: 'labels.scopeInterviewQuestion',
  PROJECT: 'labels.scopeEverything',
};

/** What an analysis counts, e.g. "3 interviews". */
export const UNIT: Record<AnalysisScope, Key> = {
  SURVEY_QUESTION: 'labels.answers',
  INTERVIEW_QUESTION: 'labels.interviews',
  PROJECT: 'labels.participantsAndResponses',
};

export const QUESTION_TYPE: Record<QuestionType, Key> = {
  short_text: 'labels.shortText',
  long_text: 'labels.longText',
  number: 'labels.number',
  single_choice: 'labels.singleChoice',
  multiple_choice: 'labels.multipleChoice',
  date: 'labels.date',
  yes_no: 'labels.yesNo',
};

export const EMAIL_EVENT: Record<EmailChangeRecordEntry['event'], Key> = {
  CHANGED: 'emailChange.historyChanged',
  LOCKED: 'emailChange.historyLocked',
  UNDONE: 'emailChange.historyUndone',
};

export const RESET_METHOD: Record<PasswordResetMethod, Key> = {
  LEAD_LINK: 'labels.resetByLeadLink',
  OWNER_LINK: 'labels.resetByOwnerLink',
  OWNER_SET: 'labels.resetByOwnerPassword',
  EMAIL: 'labels.resetByEmail',
  OWNER_EMAIL: 'labels.resetByOwnerEmail',
  OWNER_SCRIPT: 'labels.resetByOwnerScript',
};

const REDACTION: Record<keyof RedactionPreview['redactions'], Key> = {
  name: 'labels.names',
  phone: 'labels.phoneNumbers',
  email: 'labels.emailAddresses',
  url: 'labels.webLinks',
  idNumber: 'labels.idNumbers',
};

/** "2 names, 1 phone number": what was removed; empty if nothing. */
export const removedText = (redactions: RedactionPreview['redactions'], t: T): string =>
  (Object.keys(REDACTION) as (keyof typeof REDACTION)[])
    .filter((kind) => redactions[kind] > 0)
    .map((kind) => t(REDACTION[kind], { count: redactions[kind] }))
    .join(', ');

const AI_BLOCK: Record<AiBlock, Key> = {
  no_key: 'aiSwitch.noKey',
  platform_off: 'aiSwitch.platformOff',
  project_off: 'aiSwitch.projectOff',
  provider_changed: 'aiSwitch.providerChanged',
  daily_limit: 'aiSwitch.dailyLimit',
};

/** Why an analysis can't start now; `link` draws the link to the project's settings. */
export const aiBlockText = (
  block: AiBlock,
  ai: Pick<ProjectAi, 'providerName' | 'dailyLimit'>,
  t: T,
  link: (text: string) => ReactNode,
): ReactNode => t.rich(AI_BLOCK[block], { provider: ai.providerName, limit: ai.dailyLimit }, { link });
