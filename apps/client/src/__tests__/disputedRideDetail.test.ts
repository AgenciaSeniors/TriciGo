import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import es from '../../../../packages/i18n/src/locales/es/rider.json';
import en from '../../../../packages/i18n/src/locales/en/rider.json';
import pt from '../../../../packages/i18n/src/locales/pt/rider.json';

// A disputed ride stays in Mis viajes (getRideHistoryFiltered includes it),
// and its row opens the ride detail. That screen had no label for the status:
// its header showed the raw "disputed" in the red badge of a cancelled ride.

const detail = readFileSync(fileURLToPath(new URL('../../app/ride/[id].tsx', import.meta.url)), 'utf8');

function statusLabelMap(code: string): string {
  const start = code.indexOf('const STATUS_LABEL');
  if (start < 0) throw new Error('STATUS_LABEL not found');
  return code.slice(start, code.indexOf('};', start));
}

describe('ride detail of a disputed ride', () => {
  it('labels the status "En disputa"', () => {
    expect(statusLabelMap(detail)).toMatch(/disputed:\s*t\('rides_history\.disputed'/);
    for (const locale of [es, en, pt]) {
      expect((locale as { rides_history: Record<string, string> }).rides_history.disputed).toBeTruthy();
    }
    expect(es.rides_history.disputed).toBe('En disputa');
  });

  it('shows it as a warning, not as the red badge of a cancelled ride', () => {
    const badge = detail.slice(detail.indexOf('<StatusBadge'), detail.indexOf('/>', detail.indexOf('<StatusBadge')));
    expect(badge).toMatch(/ride\.status === 'disputed'\s*\?\s*'warning'/);
  });
});
