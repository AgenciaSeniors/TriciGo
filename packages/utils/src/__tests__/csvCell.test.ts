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

  it('quotes a semicolon or a tab too', () => {
    expect(csvCell('Juan; Pedro')).toBe('"Juan; Pedro"');
    expect(csvCell('Ana\tPérez')).toBe('"Ana\tPérez"');
  });

  // Our cells are joined with commas. A program that splits on ";" sees a quote in the middle of its
  // cell as a letter, and cuts inside it: what follows the ";" is a cell of its own.
  it('keeps what follows a semicolon, a tab or a line break inside a cell from running as a formula', () => {
    expect(csvCell('Juan;=1+1')).toBe('"Juan;\'=1+1"');
    expect(csvCell('Ana\t@SUM(A1)')).toBe('"Ana\t\'@SUM(A1)"');
    expect(csvCell('Gracias; "=HYPERLINK(CHAR(104));+1+cmd|calc')).toBe('"Gracias; ""\'=HYPERLINK(CHAR(104));\'+1+cmd|calc"');
    expect(csvCell('a\n-2+3')).toBe('"a\n\'-2+3"');
    expect(csvCell('Vuelto; -200; +53 5555 0100')).toBe('"Vuelto; -200; +53 5555 0100"');
    expect(csvCell('Gracias; a = b')).toBe('"Gracias; a = b"');
  });

  it('keeps a spreadsheet from running a name as a formula', () => {
    expect(csvCell('=HYPERLINK("http://x","clic")')).toBe('"\'=HYPERLINK(""http://x"",""clic"")"');
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvCell('+1+cmd|calc')).toBe("'+1+cmd|calc");
    expect(csvCell('-2+3')).toBe("'-2+3");
    expect(csvCell('\t=1')).toBe('"\'\t\'=1"');
  });

  it('leaves phone numbers and signed amounts alone', () => {
    expect(csvCell('+5355550100')).toBe('+5355550100');
    expect(csvCell('+53 5555 0100')).toBe('+53 5555 0100');
    expect(csvCell('-200')).toBe('-200');
    expect(csvCell('-1500.50')).toBe('-1500.50');
    expect(csvCell(-200)).toBe('-200');
  });
});
