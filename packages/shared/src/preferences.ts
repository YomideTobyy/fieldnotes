import { z } from 'zod';
import { TIME_ZONES } from './time-zones.js';

// How each person likes FieldNotes to look (Phase 10). Stored per account, so
// the dashboard and the app share them. They change only how things are shown:
// the data itself (and every export) stays in UTC.

/**
 * The languages the interface is translated into, each in its own name. To add
 * one, see "Adding a language" in the README.
 */
export const LANGUAGES = {
  en: 'English',
} as const;
export type Language = keyof typeof LANGUAGES;
export const LANGUAGE_CODES = Object.keys(LANGUAGES) as [Language, ...Language[]];

/** How dates are written: "16 Dec 2026", "16/12/2026", "12/16/2026" or "2026-12-16". */
export const DATE_FORMATS = ['text', 'dmy', 'mdy', 'iso'] as const;
export type DateFormat = (typeof DATE_FORMATS)[number];

export const THEMES = ['system', 'light', 'dark'] as const;
export type ThemeChoice = (typeof THEMES)[number];

export const TEXT_SIZES = ['normal', 'large', 'extra_large'] as const;
export type TextSize = (typeof TEXT_SIZES)[number];
/** How much bigger text gets. */
export const TEXT_SCALE: Record<TextSize, number> = { normal: 1, large: 1.15, extra_large: 1.3 };

const timeZoneSchema = z.string().refine((zone) => TIME_ZONES.includes(zone), 'Choose a time zone from the list');

export const preferencesSchema = z.object({
  /** null: the time zone of the device being used. */
  timeZone: timeZoneSchema.nullable(),
  dateFormat: z.enum(DATE_FORMATS),
  theme: z.enum(THEMES),
  textSize: z.enum(TEXT_SIZES),
  language: z.enum(LANGUAGE_CODES),
});
export type Preferences = z.infer<typeof preferencesSchema>;

export const DEFAULT_PREFERENCES: Preferences = {
  timeZone: null,
  dateFormat: 'text',
  theme: 'system',
  textSize: 'normal',
  language: 'en',
};

/** PATCH /me/preferences: send what changes. */
export const updatePreferencesSchema = z
  .strictObject(preferencesSchema.partial().shape)
  .refine((body) => Object.values(body).some((value) => value !== undefined), { message: 'Send at least one preference' });
export type UpdatePreferencesInput = z.infer<typeof updatePreferencesSchema>;

/**
 * Preferences from a source that may be older or newer than this code (the
 * database, a phone that hasn't been updated, an older server): each value
 * that isn't known here falls back to its default, the others are kept.
 */
export function readPreferences(value: unknown): Preferences {
  const given = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  const read = <K extends keyof Preferences>(key: K): Preferences[K] => {
    const parsed = preferencesSchema.shape[key].safeParse(given[key]);
    return parsed.success ? (parsed.data as Preferences[K]) : DEFAULT_PREFERENCES[key];
  };
  return {
    timeZone: read('timeZone'),
    dateFormat: read('dateFormat'),
    theme: read('theme'),
    textSize: read('textSize'),
    language: read('language'),
  };
}

// ---------------------------------------------------------------------------
// Showing dates and times
// ---------------------------------------------------------------------------

export interface DateStyle {
  timeZone: string;
  dateFormat: DateFormat;
  language: Language;
}

/** Month names follow the language; English uses day-month-year order. */
const locale = (language: Language) => (language === 'en' ? 'en-GB' : language);

/** The zone if this device knows it, else UTC. */
export function usableTimeZone(zone: string | null | undefined): string {
  if (!zone) return 'UTC';
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: zone });
    return zone;
  } catch {
    return 'UTC';
  }
}

interface Parts {
  year: string;
  month: string;
  day: string;
  hour: string;
  minute: string;
}

function partsIn(date: Date, timeZone: string): Parts {
  const parts: Record<string, string> = {};
  const format = new Intl.DateTimeFormat('en-GB', {
    timeZone: usableTimeZone(timeZone),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  for (const part of format.formatToParts(date)) parts[part.type] = part.value;
  return parts as unknown as Parts;
}

function writeDate({ year, month, day }: Pick<Parts, 'year' | 'month' | 'day'>, style: Pick<DateStyle, 'dateFormat' | 'language'>): string {
  switch (style.dateFormat) {
    case 'dmy':
      return `${day}/${month}/${year}`;
    case 'mdy':
      return `${month}/${day}/${year}`;
    case 'iso':
      return `${year}-${month}-${day}`;
    case 'text': {
      const noon = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), 12));
      const name = new Intl.DateTimeFormat(locale(style.language), { month: 'short', timeZone: 'UTC' }).format(noon);
      return `${Number(day)} ${name} ${year}`;
    }
  }
}

/** A moment: "16 Dec 2026, 14:05" in the person's time zone and date format. */
export function formatMoment(iso: string | Date, style: DateStyle): string {
  const date = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(date.getTime())) return '-';
  const parts = partsIn(date, style.timeZone);
  return `${writeDate(parts, style)}, ${parts.hour}:${parts.minute}`;
}

/** A calendar date ("2026-12-16", e.g. a consent date): the same day everywhere, whatever the time zone. */
export function formatDay(day: string, style: Pick<DateStyle, 'dateFormat' | 'language'>): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(day);
  return match ? writeDate({ year: match[1]!, month: match[2]!, day: match[3]! }, style) : day;
}
