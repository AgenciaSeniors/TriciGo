import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  formatAdminDate,
  formatAdminDateShort,
  formatAdminDay,
  formatAdminLongDay,
  formatAdminTime,
} from '../formatDate';

// TG-155: the panel shows every date and time one way, in Cuba's clock. The
// formatters live in lib/formatDate.ts; nothing else formats a date itself.
const SRC = join(__dirname, '..', '..');
const FORMATTER = join('lib', 'formatDate.ts');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

/** Date output written outside the formatter. Number.toLocaleString stays allowed. */
const RAW_DATE = [
  /\.toLocaleDateString\(/,
  /\.toLocaleTimeString\(/,
  /Intl\.DateTimeFormat\(/,
  /\.toLocaleString\([^)]*(timeZone|dateStyle|timeStyle|month|hour)/,
  /new Date\([^)]*\)\.toLocaleString\(/,
];

describe('panel dates', () => {
  it('no file outside lib/formatDate.ts formats a date itself', () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(SRC)) {
      const rel = relative(SRC, file);
      if (rel === FORMATTER) continue;
      readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
        if (RAW_DATE.some((re) => re.test(line))) offenders.push(`${rel.split(sep).join('/')}:${i + 1}`);
      });
    }
    expect(offenders).toEqual([]);
  });

  it('shows times in Cuba, whatever the browser zone', () => {
    // 2026-01-15 18:30 UTC is 13:30 in Havana (UTC−5 in January).
    expect(formatAdminTime('2026-01-15T18:30:00Z')).toBe('13:30');
    expect(formatAdminDate('2026-01-15T18:30:00Z')).toContain('13:30');
    expect(formatAdminDateShort('2026-01-15T03:00:00Z')).toBe(formatAdminDay('2026-01-14'));
  });

  it('reads a YYYY-MM-DD as that day, with no zone shift', () => {
    expect(formatAdminDay('2026-09-28')).toBe(formatAdminDateShort('2026-09-28T12:00:00Z'));
    expect(formatAdminDay('2026-09-28', 6)).toBe(formatAdminDateShort('2026-10-04T12:00:00Z'));
    expect(formatAdminDay('')).toBe('—');
  });

  it('writes the long day of the home greeting in Cuba', () => {
    // 03:00 UTC on the 15th is still the 14th in Havana.
    expect(formatAdminLongDay(new Date('2026-01-15T03:00:00Z'))).toMatch(/14 de enero/);
  });

  it('returns a dash for a missing value', () => {
    expect(formatAdminTime(null)).toBe('—');
    expect(formatAdminDate(undefined)).toBe('—');
  });
});
