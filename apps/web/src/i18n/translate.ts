import {
  createMessages,
  formatDay,
  formatMoment,
  type DateStyle,
  type Language,
  type MessageFile,
  type MessageKey,
  type MessageParams,
} from '@fieldnotes/shared';
import { createElement, Fragment, type ReactNode } from 'react';
import en from './en.json';

// The dashboard's text. One file per language in this folder; to add one, see
// "Adding a language" in the README.
const FILES: Record<Language, MessageFile> = { en };

export type Key = MessageKey<typeof en>;

/**
 * `t('account.title')` gives the text in the person's language. It also shows
 * dates their way: `t.when(...)` a moment, `t.day(...)` a calendar date.
 */
export interface T {
  (key: Key, params?: MessageParams): string;
  /** A message with <tags>: each tag is drawn by the function of that name. */
  rich(key: Key, params: MessageParams, tags: Record<string, (text: string) => ReactNode>): ReactNode;
  /** "16 Dec 2026, 14:05" in the person's time zone and date format; "-" for nothing. */
  when(iso: string | null | undefined): string;
  /** 12345 -> "12,345", the way the language writes numbers. */
  number(value: number): string;
  /** A date without a time ("2026-12-16"), in the person's date format. */
  day(date: string): string;
}

export function makeT(style: DateStyle): T {
  const messages = createMessages(style.language, FILES[style.language], en);
  const t = (key: Key, params?: MessageParams) => messages.text(key, params);
  return Object.assign(t, {
    rich: (key: Key, params: MessageParams, tags: Record<string, (text: string) => ReactNode>) =>
      messages
        .parts(key, params)
        .map((part, index) =>
          createElement(Fragment, { key: index }, typeof part === 'string' ? part : (tags[part.tag]?.(part.text) ?? part.text)),
        ),
    when: (iso: string | null | undefined) => (iso ? formatMoment(iso, style) : '-'),
    number: (value: number) => new Intl.NumberFormat(style.language).format(value),
    day: (date: string) => formatDay(date, style),
  });
}

/** English, UTC: for code (and tests) that runs without a signed-in person. */
export const english: T = makeT({ language: 'en', timeZone: 'UTC', dateFormat: 'text' });
