// Translations (Phase 10): the small core the dashboard and the app share.
//
// Each app keeps its interface text in one file per language, in sections:
//
//   { "account": { "title": "Your account", "signedOut_one": "{count} sign-in ended.", ... } }
//
// - {name} is filled in by the code;
// - <b>...</b>, <link>...</link> mark a part the screen shows as bold, as a link...;
// - keys ending in _one / _other (and _zero, _two, _few, _many, for languages that
//   need them) are plural forms, chosen by {count}.
//
// English is complete; anything another language's file leaves out is shown in
// English. See "Adding a language" in the README.

/** A complete language file, or part of one. */
export type MessageFile = Readonly<Record<string, Readonly<Record<string, string>>>>;

type PluralForm = 'zero' | 'one' | 'two' | 'few' | 'many' | 'other';
type WithoutPlural<K extends string> = K extends `${infer Base}_${PluralForm}` ? Base : K;

/** "section.key" of every message in a file; the plural forms of one message share a key. */
export type MessageKey<M> = {
  [Section in keyof M & string]: `${Section}.${WithoutPlural<keyof M[Section] & string>}`;
}[keyof M & string];

export type MessageParams = Readonly<Record<string, string | number | null | undefined>>;

/** A piece of a message: plain text, or text inside a <tag>. */
export type MessagePart = string | { tag: string; text: string };

function pluralForm(language: string, count: number): PluralForm {
  try {
    return new Intl.PluralRules(language).select(count);
  } catch {
    return count === 1 ? 'one' : 'other'; // a phone without plural rules
  }
}

/** Finds a message: in this language, else in English, else the key itself (so a mistake is visible, not a crash). */
function find(file: MessageFile, fallback: MessageFile, language: string, key: string, count: unknown): string {
  const dot = key.indexOf('.');
  const section = key.slice(0, dot);
  const name = key.slice(dot + 1);
  for (const [messages, lang] of [[file, language], [fallback, 'en']] as const) {
    const entries = messages[section];
    if (!entries) continue;
    if (typeof count === 'number') {
      const plural = entries[`${name}_${pluralForm(lang, count)}`] ?? entries[`${name}_other`];
      if (plural !== undefined) return plural;
    }
    if (entries[name] !== undefined) return entries[name];
  }
  return key;
}

const fill = (text: string, params: MessageParams) =>
  text.replace(/\{(\w+)\}/g, (whole, name: string) => (Object.hasOwn(params, name) ? String(params[name] ?? '') : whole));

export interface Messages {
  text(key: string, params?: MessageParams): string;
  /**
   * A message with <tags>, in pieces. The tags are read before the values are
   * filled in, so a name like "<b>" stays plain text.
   */
  parts(key: string, params?: MessageParams): MessagePart[];
}

export function createMessages(language: string, file: MessageFile, english: MessageFile): Messages {
  const raw = (key: string, params: MessageParams) => find(file, english, language, key, params.count);
  return {
    text: (key, params = {}) => fill(raw(key, params), params),
    parts(key, params = {}) {
      const parts: MessagePart[] = [];
      const message = raw(key, params);
      const tags = /<(\w+)>([\s\S]*?)<\/\1>/g;
      let from = 0;
      for (const match of message.matchAll(tags)) {
        if (match.index > from) parts.push(fill(message.slice(from, match.index), params));
        parts.push({ tag: match[1]!, text: fill(match[2]!, params) });
        from = match.index + match[0].length;
      }
      if (from < message.length) parts.push(fill(message.slice(from), params));
      return parts;
    },
  };
}

/**
 * What is wrong with a translation compared to the English file: keys that
 * don't exist, and messages whose {values} or <tags> differ. Missing
 * messages are fine (English is shown) and only counted. Used by each app's
 * tests, so a new language is checked automatically.
 */
export function translationProblems(file: MessageFile, english: MessageFile): { problems: string[]; missing: number } {
  const marks = (text: string) => [...new Set(text.match(/\{\w+\}|<\/?\w+>/g) ?? [])].filter((m) => m !== '{count}').sort().join(' ');
  const problems: string[] = [];
  for (const [section, entries] of Object.entries(file)) {
    for (const [key, text] of Object.entries(entries)) {
      const base = key.replace(/_(zero|one|two|few|many|other)$/, '');
      const source = english[section]?.[key] ?? english[section]?.[`${base}_other`];
      if (source === undefined) problems.push(`${section}.${key}: not in the English file`);
      else if (marks(source) !== marks(text)) problems.push(`${section}.${key}: needs exactly these: ${marks(source) || '(none)'}`);
    }
  }
  const missing = Object.entries(english).flatMap(([section, entries]) =>
    Object.keys(entries).filter((key) => file[section]?.[key] === undefined),
  ).length;
  return { problems, missing };
}
