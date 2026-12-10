import { describe, expect, it } from 'vitest';
import { addressLostItsStreet, cleanAddress } from '../addressPlaces';
import {
  cleanPlaceName,
  cubanStreetLine,
  houseBehindStreet,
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

describe('cleanAddress', () => {
  it('drops a Plus code and the country', () => {
    expect(cleanAddress('4JG2+X45, La Habana, Cuba')).toBe('La Habana');
    expect(cleanAddress('4JG2+X45')).toBe('');
    expect(cleanAddress('4JVC+HR3 La Habana')).toBe('La Habana');
  });

  it('drops a postal code, which is five digits after a Cuban place', () => {
    for (const [raw, out] of [
      ['4MP2+X42, Calle 100, La Habana 10100, Cuba', 'Calle 100, La Habana'],
      ['4JVC+HR3 La Habana 10100', 'La Habana'],
      ['Calle 23, La Habana, 10400', 'Calle 23, La Habana'],
      ['Santa Catalina 5, 10 de Octubre 10700, La Habana', 'Santa Catalina 5, 10 de Octubre, La Habana'],
      ['Calle B, Reparto Eléctrico 10900, La Habana', 'Calle B, Reparto Eléctrico, La Habana'],
    ] as const) expect(cleanAddress(raw), raw).toBe(out);
  });

  it('keeps five digits anywhere else: they may be the house', () => {
    for (const address of [
      'Casa de Ana, Avenida 51 No. 12207, Marianao', 'Casa de Ana, 51 #12207, Marianao', 'Avenida 51, 12207, Marianao',
      'Avenida 51, No. 12207, Marianao', 'Avenida 51 12207, Marianao',
      // San Isidro is also a street: not sure, so it stays.
      'Obispo, San Isidro 10100',
    ]) expect(cleanAddress(address), address).toBe(address);
  });

  it('never returns coordinates', () => {
    expect(cleanAddress('37.42200, -122.08406')).toBe('');
  });

  // The text does not say whether "N NAME" is a house on a street or a name.
  it('never moves a word: not a house number, not a name that starts with one', () => {
    for (const address of [
      '402 Cuba, La Habana', '1060 Calle 23, La Habana', '212 Café, Obispo, La Habana', '212 Cafe, Calle Obispo #55, La Habana',
      "304 O'Reilly, Calle O'Reilly #304, La Habana", '5 Esquinas, Habana 104, La Habana', '18 Plantas, Avenida XX Aniversario, Holguín',
      '402 Cuba, Cuba e/ Obrapía y Lamparilla, La Habana Vieja', '23 y 12, Vedado', '23 e/ L y M, Vedado', '10 de Octubre #456, La Habana',
      '23 No. 1206 e/ 12 y 14, Vedado', '41 1820 e/ 18 y 20, Playa', '26 B e/ 23 y 25, Nuevo Vedado', '80 (K)', '6 Oeste entre 14 y 15 Norte',
      'Línea e/ G y H, Plaza de la Revolución, La Habana', 'Hotel Nacional, Calle 21 y O',
    ]) {
      expect(cleanAddress(address), address).toBe(address);
      expect(cleanAddress(`${address}, Cuba`), address).toBe(address);
    }
  });

  it('writes the numeral of Carlos III', () => {
    expect(cleanAddress('Carlos lll, La Habana')).toBe('Carlos III, La Habana');
    expect(cleanAddress('Avenida Carlos ll')).toBe('Avenida Carlos II');
  });

  it('repairs owner-typed punctuation', () => {
    expect(cleanAddress('Belascoain. 409e/ S.Jose, y, Zanja')).toBe('Belascoain. 409 e/ S.Jose y Zanja');
  });

  it('is idempotent', () => {
    for (const raw of ['402 Cuba, La Habana, Cuba', '4JG2+X45, La Habana', 'Carlos lll', 'Belascoain. 409e/ S.Jose, y, Zanja', 'La Habana 10100, Cuba']) {
      const once = cleanAddress(raw);
      expect(cleanAddress(once)).toBe(once);
    }
  });

  it('returns "" for nothing', () => {
    expect(cleanAddress(null)).toBe('');
    expect(cleanAddress('  ')).toBe('');
    expect(cleanAddress('Cuba')).toBe('');
  });
});

describe('houseBehindStreet', () => {
  it('moves the number behind the street the geocoder names', () => {
    expect(houseBehindStreet('402 Cuba', ['Cuba'])).toBe('Calle Cuba #402');
    expect(houseBehindStreet('1060 Calle 23', ['Calle 23'])).toBe('Calle 23 #1060');
    expect(houseBehindStreet('12 P.º de Martí', ['Paseo de Martí', 'P.º de Martí'])).toBe('Paseo de Martí #12');
    expect(houseBehindStreet('C. 23', ['Calle 23', 'C. 23'])).toBe('Calle 23');
    expect(houseBehindStreet('17 CARDENAS', [null, undefined, 'Cárdenas'])).toBe('Calle Cárdenas #17');
  });

  it('leaves any other text alone', () => {
    for (const [text, streets] of [
      ['212 Cafe', ['Obispo']], ['18 Plantas', ['Avenida XX Aniversario']], ['402 Cuba', []], ['402 Cuba', ['']],
      ['10 de Octubre', ['10 de Octubre']], ['17 D', ['17 D']], ['23 y 12', ['Avenida 23']], ['402 Cuba e/ Obrapía y Lamparilla', ['Cuba']], ['', ['Cuba']],
    ] as const) expect(houseBehindStreet(text, streets), text).toBe(text);
  });
});

describe('cleanPlaceName', () => {
  it('keeps every word of a name', () => {
    for (const name of [
      "304 O'Reilly", '402 Cuba', '212 Cafe', '18 Plantas', 'Banco Popular de Ahorro, Cuba', '231 21025 Habana', '28 d mar, Miramar, La Habana. Cuba',
      '1910 Restaurante & Bar', '23 y 12', 'Cuba',
    ]) {
      expect(cleanPlaceName(name, '55 Obispo, La Habana, Cuba'), name).toBe(name);
    }
    expect(cleanPlaceName('Carlos lll')).toBe('Carlos III');
    expect(cleanPlaceName('Escuela Kim Il Sung')).toBe('Escuela Kim Il Sung');
  });

  it('a Plus code, a coordinate or a bare number is not a name', () => {
    expect(cleanPlaceName('4JG2+X45')).toBe('');
    expect(cleanPlaceName('23.13000, -82.39000')).toBe('');
    expect(cleanPlaceName('9')).toBe('');
    expect(cleanPlaceName(null)).toBe('');
  });

  it('a Plus code with a piece of its own address is not a name either; with anything else it is', () => {
    expect(cleanPlaceName('4MP2+X42 Baracoa', '4MP2+X42 Baracoa')).toBe('');
    expect(cleanPlaceName('4JG2+X45, La Habana', '4JG2+X45, La Habana, Cuba')).toBe('');
    expect(cleanPlaceName('Taller Paco 4JG2+X45', '4JG2+X45, La Habana')).toBe('Taller Paco');
  });

  it('a place called by a number keeps it; the number of its own house is none', () => {
    expect(cleanPlaceName('1830', 'Malecón y 22, La Habana, Cuba')).toBe('1830');
    expect(cleanPlaceName('402', '402 Cuba, La Habana, Cuba')).toBe('');
    expect(cleanPlaceName('9', 'Calle 23, La Habana')).toBe('');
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
