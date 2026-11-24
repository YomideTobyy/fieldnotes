// Turning what is typed into answers (plain functions: tested without a phone).

/** Today on the phone's calendar, as "YYYY-MM-DD". */
export function todayIso(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * What was typed in a number box -> the answer. "12", "-3", "2.5" and "2,5"
 * are numbers; blank is no answer; anything else is kept as typed, so the
 * check on finishing says "must be a number" instead of losing it.
 */
export function numberAnswer(text: string): number | string | null {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const normalized = trimmed.replace(',', '.');
  return /^-?\d+(\.\d+)?$/.test(normalized) ? Number(normalized) : trimmed;
}
