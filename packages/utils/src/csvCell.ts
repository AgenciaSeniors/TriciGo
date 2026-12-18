/**
 * One CSV cell, safe to open in Excel or Google Sheets.
 *
 * - Quotes a cell that holds a comma, a semicolon, a tab, a quote or a line break, doubling the
 *   quotes. Spanish and Portuguese Excel split cells on ";", so a quoted cell stays one cell there.
 * - A cell that starts with `=`, `@`, a tab or a carriage return, or with `+`/`-` followed by
 *   anything but a number, gets a leading `'`: otherwise the spreadsheet runs it as a formula.
 *   Names and addresses in our exports are typed by users, so `=HYPERLINK(...)` in a name would
 *   become a live link (OWASP "CSV injection"). Phone numbers (`+53…`) and signed amounts (`-200`)
 *   are numbers, not formulas, and are left as they are.
 */
const FORMULA_START = /^[=@\t\r]/;
const SIGNED_NUMBER = /^[+-][\d\s.,]*$/;

export function csvCell(value: unknown): string {
  let str = value == null ? '' : String(value);
  if (FORMULA_START.test(str) || ((str.startsWith('+') || str.startsWith('-')) && !SIGNED_NUMBER.test(str))) {
    str = `'${str}`;
  }
  if (/[",;\t\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}
