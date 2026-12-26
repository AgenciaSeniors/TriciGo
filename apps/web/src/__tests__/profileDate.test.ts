import { describe, expect, it } from 'vitest';
import { formatProfileDate, formatProfileHour } from '@/lib/profileDate';

const plain = (text: string) => text.replace(/[\s\u00a0\u202f.]/g, '').toLowerCase();

describe('hours of the account pages', () => {
  it('an hour without a day reads like the hour of a date', () => {
    // 12:30 UTC on 2026-12-14 is 8:30 a.m. in Cuba (UTC-4 until November 2027).
    for (const language of ['es', 'en', 'pt']) {
      const ofDate = formatProfileDate('2026-12-14T12:30:00Z', language, { hour: 'numeric', minute: '2-digit' });
      expect(formatProfileHour('08:30:00', language)).toBe(ofDate.replace(/\s/g, '\u00a0'));
    }
    expect(plain(formatProfileHour('08:30:00', 'es'))).toBe('8:30am');
    expect(plain(formatProfileHour('22:05', 'es'))).toBe('10:05pm');
  });

  it('something that is not an hour is shown as it came', () => {
    expect(formatProfileHour('mañana', 'es')).toBe('mañana');
    expect(formatProfileHour('', 'es')).toBe('');
  });
});
