import { describe, expect, it } from 'vitest';
import { mapLabelLocale } from '../mapLabelLocale';

describe('mapLabelLocale', () => {
  it.each(['es', 'en', 'pt'])('keeps the supported language %s', (language) => {
    expect(mapLabelLocale(language)).toBe(language);
  });

  it.each(['fr', '', undefined])('falls back to Spanish for %s', (language) => {
    expect(mapLabelLocale(language)).toBe('es');
  });
});
