/**
 * One CSV cell, safe to open in Excel or Google Sheets.
 *
 * - Quotes a cell that holds a comma, a semicolon, a tab, a quote or a line break, doubling the
 *   quotes.
 * - A cell that starts with `=`, `@`, a tab or a carriage return, or with `+`/`-` followed by
 *   anything but a number, gets a leading `'`: otherwise the spreadsheet runs it as a formula.
 *   Names and addresses in our exports are typed by users, so `=HYPERLINK(...)` in a name would
 *   become a live link (OWASP "CSV injection"). Phone numbers (`+53…`) and signed amounts (`-200`)
 *   are numbers, not formulas, and are left as they are.
 * - The same after a semicolon, a tab or a line break inside a cell. Spanish and Portuguese Excel split
 *   on ";", our cells are joined with ",", and a quote in the middle of a cell is only a letter: the
 *   quotes do not hold there, and what follows the ";" starts a cell.
 */
const FORMULA_START = /^[=@\t\r]/;
const SIGNED_NUMBER = /^[+-][\d\s.,]*$/;
const INNER_FORMULA = /([;\t\r\n][ "]*)(?=[=@]|[+-](?![\d\s.,]*(?:[";\t\r\n]|$)))/g;

export function csvCell(value: unknown): string {
  let str = value == null ? '' : String(value);
  if (FORMULA_START.test(str) || ((str.startsWith('+') || str.startsWith('-')) && !SIGNED_NUMBER.test(str))) {
    str = `'${str}`;
  }
  str = str.replace(INNER_FORMULA, "$1'");
  if (/[",;\t\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}
