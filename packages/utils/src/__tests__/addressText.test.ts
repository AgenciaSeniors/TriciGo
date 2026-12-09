import { describe, expect, it } from 'vitest';
import {
  addressLostItsStreet,
  cleanAddressText,
  cleanPlaceName,
  cleanResultName,
  cubanStreetLine,
  isCoordinateText,
  isPlusCode,
  isSameStreetName,
  isValidStreetLine,
} from '../addressText';

// Texts from the screen audit of 2026-12-08 (TG-105).

describe('isPlusCode', () => {
  it('recognises the short and full forms Google showed', () => {
    for (const code of ['4JG2+X45', '4JVC+HR3', '4JMH+RW6', '4MP2+X42', '87M2MJ4G+X4']) {
      expect(isPlusCode(code)).toBe(true);
    }
  });

  it('never matches a street token', () => {
    for (const token of ['23', 'Calle', '23+', 'G', 'Línea', 'e/', '#402', 'Carlos']) {
      expect(isPlusCode(token)).toBe(false);
    }
  });
});

describe('isCoordinateText', () => {
  it('is a bare lat, lng pair', () => {
    expect(isCoordinateText('37.42200, -122.08406')).toBe(true);
    expect(isCoordinateText('23.1136,-82.3666')).toBe(true);
    expect(isCoordinateText('Calle 23, La Habana')).toBe(false);
    expect(isCoordinateText('23 y 12')).toBe(false);
  });
});

describe('cleanAddressText', () => {
  it('drops a Plus code and the country', () => {
    expect(cleanAddressText('4JG2+X45, La Habana, Cuba')).toBe('La Habana');
    expect(cleanAddressText('4JG2+X45')).toBe('');
    expect(cleanAddressText('4JVC+HR3 La Habana')).toBe('La Habana');
  });

  it('drops a postal code', () => {
    expect(cleanAddressText('4MP2+X42, Calle 100, La Habana 10100, Cuba')).toBe('Calle 100, La Habana');
    expect(cleanAddressText('Calle 23, La Habana, 10400')).toBe('Calle 23, La Habana');
  });

  it('never returns coordinates', () => {
    expect(cleanAddressText('37.42200, -122.08406')).toBe('');
  });

  it('moves the house number behind its street, the Cuban way', () => {
    expect(cleanAddressText('402 Cuba, La Habana, Cuba')).toBe('Calle Cuba #402, La Habana');
    expect(cleanAddressText('1060 Calle 23, La Habana')).toBe('Calle 23 #1060, La Habana');
  });

  it('leaves corners, blocks and date-named streets alone', () => {
    expect(cleanAddressText('23 y 12, Vedado')).toBe('23 y 12, Vedado');
    expect(cleanAddressText('23 e/ L y M, Vedado')).toBe('23 e/ L y M, Vedado');
    expect(cleanAddressText('10 de Octubre #456, La Habana')).toBe('10 de Octubre #456, La Habana');
    expect(cleanAddressText('Calle Cuba #402, La Habana')).toBe('Calle Cuba #402, La Habana');
  });

  it('writes the numeral of Carlos III', () => {
    expect(cleanAddressText('Carlos lll, La Habana')).toBe('Carlos III, La Habana');
    expect(cleanAddressText('Avenida Carlos ll')).toBe('Avenida Carlos II');
  });

  it('repairs owner-typed punctuation', () => {
    expect(cleanAddressText('Belascoain. 409e/ S.Jose, y, Zanja')).toBe('Belascoain. 409 e/ S.Jose y Zanja');
  });

  it('keeps a plain Cuban address as it is', () => {
    expect(cleanAddressText('Línea e/ G y H, Plaza de la Revolución, La Habana'))
      .toBe('Línea e/ G y H, Plaza de la Revolución, La Habana');
    expect(cleanAddressText('Hotel Nacional, Calle 21 y O')).toBe('Hotel Nacional, Calle 21 y O');
  });

  it('is idempotent', () => {
    for (const raw of ['402 Cuba, La Habana, Cuba', '4JG2+X45, La Habana', 'Carlos lll', 'Belascoain. 409e/ S.Jose, y, Zanja']) {
      const once = cleanAddressText(raw);
      expect(cleanAddressText(once)).toBe(once);
    }
  });

  it('returns "" for nothing', () => {
    expect(cleanAddressText(null)).toBe('');
    expect(cleanAddressText('  ')).toBe('');
    expect(cleanAddressText('Cuba')).toBe('');
  });
});

describe('cleanPlaceName', () => {
  it('a Plus code or a bare number is not a name', () => {
    expect(cleanPlaceName('4JG2+X45')).toBe('');
    expect(cleanPlaceName('9')).toBe('');
    expect(cleanPlaceName('402 Cuba')).toBe('402 Cuba');
  });

  it("keeps a venue named after its number", () => {
    expect(cleanPlaceName("304 O'Reilly")).toBe("304 O'Reilly");
    expect(cleanPlaceName('Carlos lll')).toBe('Carlos III');
  });
});

describe('addressLostItsStreet', () => {
  it('is true for a Plus code or a coordinate address', () => {
    expect(addressLostItsStreet('4JG2+X45, La Habana, Cuba')).toBe(true);
    expect(addressLostItsStreet('37.42200, -122.08406')).toBe(true);
    expect(addressLostItsStreet('402 Cuba, La Habana')).toBe(false);
    expect(addressLostItsStreet('')).toBe(false);
  });

  it('is false when a street follows the Plus code (cross-review R3)', () => {
    expect(addressLostItsStreet('4MP2+X42, Calle 100, La Habana 10100, Cuba')).toBe(false);
    expect(addressLostItsStreet('4JG2+X45 Calle 100, La Habana')).toBe(false);
    expect(addressLostItsStreet('4JG2+X45, Neptuno y Galiano, La Habana')).toBe(false);
    expect(addressLostItsStreet('4JG2+X45, Obispo 302, La Habana')).toBe(false);
    // A town, a neighbourhood or a municipality named like a square is no street.
    expect(addressLostItsStreet('4JG2+X45, Centro Habana, La Habana')).toBe(true);
    expect(addressLostItsStreet('4JG2+X45, Plaza de la Revolución, La Habana')).toBe(true);
    expect(addressLostItsStreet('4JG2+X45')).toBe(true);
  });
});

describe('cleanResultName (cross-review R1)', () => {
  it('names an address row by its Cuban address', () => {
    expect(cleanResultName('402 Cuba', '402 Cuba, La Habana, Cuba', 'street_address')).toBe('Calle Cuba #402');
    expect(cleanResultName('402 Calle Cuba', '402 Calle Cuba, La Habana, Cuba', 'address')).toBe('Calle Cuba #402');
    expect(cleanResultName('402 Cuba', '402 Cuba, La Habana, Cuba', null)).toBe('Calle Cuba #402');
    expect(cleanResultName('Carlos lll', 'Carlos lll, La Habana', 'route')).toBe('Carlos III');
    expect(cleanResultName('9', 'Calle 23, La Habana', 'street_address')).toBe('');
    expect(cleanResultName('4JG2+X45', '4JG2+X45, La Habana', 'plus_code')).toBe('');
  });

  it("keeps a venue's name, even one that starts with its number", () => {
    expect(cleanResultName("304 O'Reilly", "304 O'Reilly, La Habana, Cuba", 'restaurant')).toBe("304 O'Reilly");
    expect(cleanResultName('5 Esquinas', 'Habana 104, La Habana', null)).toBe('5 Esquinas');
    expect(cleanResultName('Café Fortuna', '4JG2+X45, La Habana', 'cafe')).toBe('Café Fortuna');
    expect(cleanResultName('Vedado', 'Vedado, La Habana', 'sublocality_level_1')).toBe('Vedado');
  });
});

describe('cleanAddressText keeps the venue name of a stored label (cross-review R1)', () => {
  it('reorders the house number only when no street line follows it', () => {
    expect(cleanAddressText("304 O'Reilly, Calle O'Reilly #304, La Habana")).toBe("304 O'Reilly, Calle O'Reilly #304, La Habana");
    expect(cleanAddressText('5 Esquinas, Habana 104, La Habana, Cuba')).toBe('5 Esquinas, Habana 104, La Habana');
    expect(cleanAddressText('402 Cuba, La Habana Vieja, La Habana')).toBe('Calle Cuba #402, La Habana Vieja, La Habana');
    // An older label: Google's order in front of the block line of the same street.
    expect(cleanAddressText('402 Cuba, Cuba e/ Obrapía y Lamparilla, La Habana Vieja'))
      .toBe('Calle Cuba #402, Cuba e/ Obrapía y Lamparilla, La Habana Vieja');
  });
});

describe('isSameStreetName', () => {
  it('matches an official name and its alias', () => {
    expect(isSameStreetName('Avenida de los Presidentes (Calle G)', 'Avenida de los Presidentes')).toBe(true);
    expect(isSameStreetName('Avenida de los Presidentes (Calle G)', 'Calle G')).toBe(true);
    expect(isSameStreetName('Calle G', 'G')).toBe(true);
    expect(isSameStreetName('Calle G', 'Calle H')).toBe(false);
    expect(isSameStreetName('Calle 23', 'Calle 230')).toBe(false);
  });
});

describe('cubanStreetLine', () => {
  it('a street crossed twice under two names is a corner', () => {
    expect(cubanStreetLine('Línea', ['Avenida de los Presidentes (Calle G)', 'Avenida de los Presidentes']))
      .toBe('Línea y Avenida de los Presidentes (Calle G)');
  });

  it('keeps a real block and a real corner', () => {
    expect(cubanStreetLine('Calle 23', ['Calle L', 'Calle M'])).toBe('Calle 23 e/ Calle L y Calle M');
    expect(cubanStreetLine('Calle 23', ['Calle 12'])).toBe('Calle 23 y Calle 12');
    expect(cubanStreetLine('Calle 23', [])).toBe('Calle 23');
  });

  it('drops a cross street that is the main street again', () => {
    expect(cubanStreetLine('Calle 23', ['Calle 23', 'Calle 12'])).toBe('Calle 23 y Calle 12');
  });
});

describe('isValidStreetLine', () => {
  it('rejects the block the audit saw', () => {
    expect(isValidStreetLine('Línea e/ Avenida de los Presidentes (Calle G) y Avenida de los Presidentes')).toBe(false);
  });

  it('rejects a block with one side, a Plus code and a coordinate', () => {
    expect(isValidStreetLine('Calle 23 e/ Calle L')).toBe(false);
    expect(isValidStreetLine('4JG2+X45')).toBe(false);
    expect(isValidStreetLine('23.1, -82.3')).toBe(false);
    expect(isValidStreetLine('')).toBe(false);
  });

  it('accepts a street, a corner and a block', () => {
    expect(isValidStreetLine('Calle Obispo')).toBe(true);
    expect(isValidStreetLine('Línea y Avenida de los Presidentes (Calle G)')).toBe(true);
    expect(isValidStreetLine('Calle 23 e/ Calle L y Calle M')).toBe(true);
  });
});
