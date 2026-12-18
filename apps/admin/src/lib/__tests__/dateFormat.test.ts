import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  formatAdminDate,
  formatAdminDateShort,
  formatAdminDay,
  formatAdminDayYear,
  formatAdminLongDay,
  formatAdminTime,
} from '../formatDate';
import { findRawDates } from './dateGuard';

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

const PROJECT = join(SRC, '..');
const FIXTURES = join(__dirname, 'fixtures');
const RAW_FIXTURE = join(FIXTURES, 'rawDates.ts');
const NUMBER_FIXTURE = join(FIXTURES, 'allowedNumbers.ts');
const DERIVED_FIXTURE = join(FIXTURES, 'derivedDates.ts');
const guard = (files: string[]) =>
  findRawDates({ projectDir: PROJECT, files, extraFiles: [RAW_FIXTURE, NUMBER_FIXTURE, DERIVED_FIXTURE], relativeTo: SRC });

describe('panel dates', () => {
  it('no file outside lib/formatDate.ts formats a date itself', () => {
    const files = sourceFiles(SRC).filter((f) => !f.endsWith(FORMATTER));
    expect(guard(files)).toEqual([]);
  }, 60_000);

  it('the guard catches a Date formatted by variable, inline, over several lines and through ?.', () => {
    expect(guard([RAW_FIXTURE])).toEqual([
      'lib/__tests__/fixtures/rawDates.ts:4',
      'lib/__tests__/fixtures/rawDates.ts:5',
      'lib/__tests__/fixtures/rawDates.ts:6',
      'lib/__tests__/fixtures/rawDates.ts:11',
      'lib/__tests__/fixtures/rawDates.ts:12',
      'lib/__tests__/fixtures/rawDates.ts:13',
      // Cycle 2 (R5): an index access, globalThis.Intl, a destructured or aliased constructor
      // (also called without new) and a parenthesized method.
      'lib/__tests__/fixtures/rawDates.ts:14',
      'lib/__tests__/fixtures/rawDates.ts:15',
      'lib/__tests__/fixtures/rawDates.ts:17',
      'lib/__tests__/fixtures/rawDates.ts:19',
      'lib/__tests__/fixtures/rawDates.ts:20',
      'lib/__tests__/fixtures/rawDates.ts:21',
    ]);
  }, 60_000);

  it('the guard catches Date | number, a generic T extends Date and a class extending Date', () => {
    const at = (line: number) => `lib/__tests__/fixtures/derivedDates.ts:${line}`;
    expect(guard([DERIVED_FIXTURE])).toEqual([1, 2, 3, 7, 10, 12].map(at));
  }, 60_000);

  it('the guard leaves number formatting alone', () => {
    expect(guard([NUMBER_FIXTURE])).toEqual([]);
  }, 60_000);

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

  it('keeps the year of a calendar day when asked, with no zone shift', () => {
    expect(formatAdminDayYear('2025-12-31')).toBe('31 dic 2025');
    expect(formatAdminDayYear('2026-01-01')).toBe('01 ene 2026');
    expect(formatAdminDayYear(null)).toBe('—');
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
