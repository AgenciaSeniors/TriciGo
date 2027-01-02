/**
 * Generic CSV export utility for admin data tables.
 * Takes rows (array of objects) and column definitions,
 * generates a CSV file and triggers download.
 */
import { csvCell, utcIsoToHavanaLocal } from '@tricigo/utils';

type ColumnDef = {
  key: string;
  label: string;
  /** Optional formatter — called with the raw value */
  format?: (value: unknown) => string;
};

// Quotes when needed and keeps a spreadsheet from running a user-typed name as a formula.
const escapeCSV = csvCell;

export function exportToCsv(
  rows: Record<string, unknown>[],
  columns: ColumnDef[],
  filename: string,
) {
  if (rows.length === 0) return;

  const header = columns.map((c) => escapeCSV(c.label)).join(',');
  const body = rows.map((row) =>
    columns
      .map((col) => {
        const raw = row[col.key];
        const formatted = col.format ? col.format(raw) : raw;
        return escapeCSV(formatted);
      })
      .join(','),
  );

  const csv = [header, ...body].join('\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' }); // BOM for Excel
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const day = utcIsoToHavanaLocal(new Date().toISOString()).slice(0, 10);
  a.download = `${filename}-${day}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}
