import { describe, expect, it } from 'vitest';
import { buildSosSmsBody, cleanSmsField, smsPersonName, validCoordinates } from './sos-message';
// The apps' copy of the position rule (the function cannot import the package).
import { usablePosition } from '../../../packages/utils/src/geo';

describe('cleanSmsField', () => {
  it('collapses whitespace and strips control characters', () => {
    expect(cleanSmsField('  Ana \n\t María\u0000 ', 40)).toBe('Ana María');
  });

  it('truncates to the limit', () => {
    expect(cleanSmsField('a'.repeat(100), 40)).toHaveLength(40);
  });

  it('returns null for empty or non-string input', () => {
    expect(cleanSmsField('   ', 40)).toBeNull();
    expect(cleanSmsField(null, 40)).toBeNull();
    expect(cleanSmsField(undefined, 40)).toBeNull();
    expect(cleanSmsField(42 as unknown as string, 40)).toBeNull();
  });
});

describe('validCoordinates', () => {
  it('accepts real coordinates', () => {
    expect(validCoordinates(23.1357, -82.3666)).toBe(true);
    expect(validCoordinates(0, -82.3666)).toBe(true);
  });

  it.each([
    [91, 0],
    [0, 181],
    [Number.NaN, 0],
    [Number.POSITIVE_INFINITY, 0],
    ['23' as unknown as number, -82],
    // Where a missing position falls when an app writes `?? 0`: an SOS sent without a GPS
    // fix put a map link to the Gulf of Guinea in the SMS.
    [0, 0],
    [null as unknown as number, null as unknown as number],
  ])('rejects %s,%s', (lat, lng) => {
    expect(validCoordinates(lat, lng)).toBe(false);
  });
});

describe('the same position rule as the apps', () => {
  // The apps send no position when `usablePosition` says there is none, and this function
  // decides with `validCoordinates`: if the two drift apart, an app and the SMS disagree.
  it.each([
    [23.1357, -82.3666],
    [0, -82.3666],
    [90, 180],
    [-90, -180],
    [0, 0],
    [-0, -0],
    [90.0000001, 0],
    [0, -180.0000001],
    [Number.NaN, -82.36],
    [Number.POSITIVE_INFINITY, 0],
    [null, null],
    [undefined, undefined],
    [23.13, undefined],
    ['23.13', '-82.36'],
    [true, false],
  ])('%s,%s', (lat, lng) => {
    expect(validCoordinates(lat, lng)).toBe(usablePosition(lat, lng) !== null);
  });
});

describe('buildSosSmsBody', () => {
  const base = { latitude: 23.13571234, longitude: -82.36661234, riderName: null, driverName: null, vehiclePlate: null };

  it('rounds the coordinates in the maps link', () => {
    expect(buildSosSmsBody(base, 'es')).toContain('https://maps.google.com/?q=23.13571,-82.36661');
  });

  it('falls back to a generic name, in the language of the text', () => {
    expect(buildSosSmsBody(base, 'es')).toMatch(/^EMERGENCIA TriciGo: Un contacto tuyo necesita ayuda\./);
    expect(buildSosSmsBody(base, 'en')).toMatch(/^EMERGENCY TriciGo: Someone you know needs help\./);
    expect(buildSosSmsBody(base, 'pt')).toMatch(/^EMERGÊNCIA TriciGo: Um contato seu pede ajuda\./);
  });

  const onRide = { ...base, riderName: 'Ana M.', driverName: 'Carlos L.', vehiclePlate: 'P123456' };
  it('says who is driving and the plate, in the language of the text', () => {
    const map = 'https://maps.google.com/?q=23.13571,-82.36661';
    expect(buildSosSmsBody(onRide, 'es')).toBe(
      `EMERGENCIA TriciGo: Ana M. necesita ayuda. Mapa: ${map} Conductor: Carlos L. / P123456`,
    );
    expect(buildSosSmsBody(onRide, 'en')).toBe(
      `EMERGENCY TriciGo: Ana M. needs help. Map: ${map} Driver: Carlos L. / P123456`,
    );
    expect(buildSosSmsBody(onRide, 'pt')).toBe(
      `EMERGÊNCIA TriciGo: Ana M. pede ajuda. Mapa: ${map} Motorista: Carlos L. / P123456`,
    );
  });

  // UCS-2: 70 characters in one part, 67 per part when split. A part lost on the way loses the text.
  it.each(['es', 'en', 'pt'] as const)('fits in two parts with two long names and the plate (%s)', (locale) => {
    const full = buildSosSmsBody({ ...onRide, riderName: 'Alejandro P.', driverName: 'Guadalupe M.' }, locale);
    expect(full.length).toBeLessThanOrEqual(134);
  });

  it('leaves out the plate of a vehicle that has none (00745 stores "Sin chapa")', () => {
    for (const locale of ['es', 'en', 'pt'] as const) {
      expect(buildSosSmsBody({ ...onRide, vehiclePlate: 'Sin chapa' }, locale)).toMatch(/: Carlos L\.$/);
    }
    expect(buildSosSmsBody({ ...onRide, driverName: null, vehiclePlate: 'Sin chapa' }, 'es')).not.toContain('Conductor');
  });

  it('does not end in two periods when the plate is not known', () => {
    expect(buildSosSmsBody({ ...onRide, vehiclePlate: null }, 'es')).toMatch(/Conductor: Carlos L\.$/);
  });

  it('writes in Spanish for a language it does not know', () => {
    expect(buildSosSmsBody(onRide, 'gn' as unknown as 'es')).toBe(buildSosSmsBody(onRide, 'es'));
  });

  it('uses the requested locale', () => {
    expect(buildSosSmsBody(base, 'en')).toMatch(/^EMERGENCY /);
    expect(buildSosSmsBody(base, 'pt')).toMatch(/^EMERGÊNCIA /);
  });

  it('never starts with an emoji (carriers drop those)', () => {
    expect(buildSosSmsBody(base, 'es').codePointAt(0)).toBeLessThan(0x2000);
  });

  it('without a position, says it is not known and links to no place', () => {
    const unknown = { ...base, latitude: null, longitude: null, vehiclePlate: 'P123456' };
    expect(buildSosSmsBody(unknown, 'es')).toBe(
      'EMERGENCIA TriciGo: Un contacto tuyo necesita ayuda. Ubicación no disponible. Conductor: P123456',
    );
    expect(buildSosSmsBody(unknown, 'en')).toBe(
      'EMERGENCY TriciGo: Someone you know needs help. Location unavailable. Driver: P123456',
    );
    expect(buildSosSmsBody(unknown, 'pt')).toBe(
      'EMERGÊNCIA TriciGo: Um contato seu pede ajuda. Localização indisponível. Motorista: P123456',
    );
    for (const locale of ['es', 'en', 'pt'] as const) {
      expect(buildSosSmsBody(unknown, locale)).not.toContain('maps.google.com');
    }
  });
});

describe('smsPersonName', () => {
  it('keeps the first name and the next initial', () => {
    expect(smsPersonName('Ana María Pérez')).toBe('Ana M.');
    expect(smsPersonName('Yunior')).toBe('Yunior');
  });

  it('drops links, digits and symbols an owner could put in their name', () => {
    expect(smsPersonName('Visita bit.ly/x para cobrar')).toBe('Visita B.');
    expect(smsPersonName('https://evil.example 5355555555')).toBe('httpsevilexample');
    expect(smsPersonName('$$$ 123')).toBeNull();
  });

  it('caps the first word', () => {
    expect(smsPersonName('A'.repeat(50))).toBe('A'.repeat(20));
  });

  it('returns null for empty or non-string input', () => {
    expect(smsPersonName('   ')).toBeNull();
    expect(smsPersonName(null)).toBeNull();
  });
});
