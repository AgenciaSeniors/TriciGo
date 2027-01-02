import { afterEach, expect, it, vi } from 'vitest';
import { exportToCsv } from '../exportCsv';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it.each([
  // Winter before the extension, summer, then the extended summer at New Year.
  ['2026-01-15T04:59:59Z', '2026-01-14'],
  ['2026-01-15T05:00:00Z', '2026-01-15'],
  ['2026-07-15T03:59:59Z', '2026-07-14'],
  ['2026-07-15T04:00:00Z', '2026-07-15'],
  ['2027-01-01T03:59:59Z', '2026-12-31'],
  ['2027-01-01T04:00:00Z', '2027-01-01'],
])('dates the CSV filename by the day in Cuba at %s', (instant, day) => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(instant));
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = () => 'blob:synthetic-report';
    static revokeObjectURL = vi.fn();
  });
  const downloads: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push(this.download);
  });

  exportToCsv([{ name: 'Muestra' }], [{ key: 'name', label: 'Nombre' }], 'segment_by_city');

  expect(downloads).toEqual([`segment_by_city-${day}.csv`]);
});
