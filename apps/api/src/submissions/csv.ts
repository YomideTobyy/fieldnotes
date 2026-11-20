// Minimal, safe CSV writing (RFC 4180 quoting + formula-injection protection).

/**
 * Spreadsheet apps treat a cell starting with one of these as a formula, so
 * text like "=HYPERLINK(...)" typed into a survey answer could run when an
 * admin opens the export. OWASP adds tab and carriage return to the four
 * classic characters.
 */
const FORMULA_START = /^[=+\-@\t\r]/;

/** One CSV cell: always quoted; text that could be a formula gets a leading '. */
export function csvCell(value: string | number | null | undefined): string {
  let text: string;
  if (value === null || value === undefined) {
    text = '';
  } else if (typeof value === 'number') {
    // A real number (e.g. -3 from a number question) cannot be a formula: keep it numeric.
    text = Number.isFinite(value) ? String(value) : '';
  } else {
    text = FORMULA_START.test(value) ? `'${value}` : value;
  }
  return `"${text.replace(/"/g, '""')}"`;
}

/** One CSV line, ending in CRLF as RFC 4180 specifies. */
export function csvRow(cells: (string | number | null | undefined)[]): string {
  return `${cells.map(csvCell).join(',')}\r\n`;
}

/** Byte order mark: makes Excel read the file as UTF-8 (accents, non-Latin scripts). */
export const UTF8_BOM = '﻿';
