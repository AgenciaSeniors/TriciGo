import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

vi.mock('./d7.ts', () => ({ sendSmsViaD7: vi.fn() }));
vi.mock('./digits.ts', () => ({ sendSmsViaDigits: vi.fn(), digitsConfigured: () => false }));

import { numbersOn } from './sms-reach.ts';
import { parseSmsRoutes, SMS_PROVIDERS } from './sms.ts';

// The same cases as _sms_numbers_on() in the rehearsal of 00879.
const file = join(dirname(fileURLToPath(import.meta.url)), '../../tests/00879/reach.psv');
const cases = readFileSync(file, 'utf8').trimEnd().split(/\r?\n/).map((line) => line.split('|'));

describe('numbersOn: who depends on a provider, in words', () => {
  it('has the cases', () => expect(cases.length).toBeGreaterThanOrEqual(16));

  it.each(cases)('%s', (_what, routes, provider, which, words) => {
    const table = parseSmsRoutes(JSON.parse(routes), Object.keys(SMS_PROVIDERS))?.routes ?? null;
    expect(numbersOn(table, provider, which as 'only' | 'first')).toBe(words);
  });
});
