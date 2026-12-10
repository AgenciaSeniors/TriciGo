import { describe, expect, it } from 'vitest';
import { csvCell } from '../csvCell';

describe('csvCell', () => {
  it('leaves plain text, numbers and dates as they are', () => {
    expect(csvCell('María Pérez')).toBe('María Pérez');
    expect(csvCell(12)).toBe('12');
    expect(csvCell('2026-11-27')).toBe('2026-11-27');
  });

  it('writes null and undefined as an empty cell', () => {
    expect(csvCell(null)).toBe('');
    expect(csvCell(undefined)).toBe('');
  });

  it('quotes a cell with a comma, a quote or a line break, and doubles the quotes', () => {
    expect(csvCell('Vedado, La Habana')).toBe('"Vedado, La Habana"');
    expect(csvCell('el "Flaco"')).toBe('"el ""Flaco"""');
    expect(csvCell('línea 1\nlínea 2')).toBe('"línea 1\nlínea 2"');
    expect(csvCell('a\rb')).toBe('"a\rb"');
  });

  it('quotes a semicolon or a tab too: Spanish Excel splits cells on ";"', () => {
    expect(csvCell('Juan;=1+1')).toBe('"Juan;=1+1"');
    expect(csvCell('Ana\t=1+1')).toBe('"Ana\t=1+1"');
  });

  it('keeps a spreadsheet from running a name as a formula', () => {
    expect(csvCell('=HYPERLINK("http://x","clic")')).toBe('"\'=HYPERLINK(""http://x"",""clic"")"');
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvCell('+1+cmd|calc')).toBe("'+1+cmd|calc");
    expect(csvCell('-2+3')).toBe("'-2+3");
    expect(csvCell('\t=1')).toBe('"\'\t=1"');
  });

  it('leaves phone numbers and signed amounts alone', () => {
    expect(csvCell('+5355550100')).toBe('+5355550100');
    expect(csvCell('+53 5555 0100')).toBe('+53 5555 0100');
    expect(csvCell('-200')).toBe('-200');
    expect(csvCell('-1500.50')).toBe('-1500.50');
    expect(csvCell(-200)).toBe('-200');
  });
});
