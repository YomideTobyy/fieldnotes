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
import en from './en.json';

// The app's text, one file per language in this folder. To add one, see
// "Adding a language" in the README.
export const FILES: Record<Language, MessageFile> = { en };

export type Key = MessageKey<typeof en>;

export interface T {
  (key: Key, params?: MessageParams): string;
  /** "16 Dec 2026, 14:05" in the person's time zone and date format. */
  when(iso: string): string;
  /** A date without a time ("2026-12-16"), in the person's date format. */
  day(date: string): string;
}

export function makeT(style: DateStyle): T {
  const messages = createMessages(style.language, FILES[style.language], en);
  const t = (key: Key, params?: MessageParams) => messages.text(key, params);
  return Object.assign(t, {
    when: (iso: string) => formatMoment(iso, style),
    day: (date: string) => formatDay(date, style),
  });
}
