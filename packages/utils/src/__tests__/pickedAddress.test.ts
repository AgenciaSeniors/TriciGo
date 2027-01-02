import { describe, expect, it } from 'vitest';
import { completeAddress, ownName, pickedLabel } from '../pickedAddress';

// TG-105, cross-review round 6. The street line of a point arrives after the
// rider picked a place. It used to replace what they picked, keeping a part by
// a rule about the text; every round found a part it lost. Now it only adds.

const OBISPO = { street: 'Obispo e/ Cuba y San Ignacio', municipality: 'La Habana Vieja', province: 'La Habana' };
const LINEA = { street: 'Línea y Avenida de los Presidentes (Calle G)', municipality: 'Plaza de la Revolución' };

describe('completeAddress', () => {
  it('writes the line after the address, before its town, without asking if it is the same street', () => {
    expect(completeAddress('Calle Obispo #55, La Habana', OBISPO)).toBe('Calle Obispo #55, Obispo e/ Cuba y San Ignacio, La Habana Vieja, La Habana');
    expect(completeAddress('Calle Cuba #402, La Habana', LINEA))
      .toBe('Calle Cuba #402, Línea y Avenida de los Presidentes (Calle G), Plaza de la Revolución, La Habana');
    // Round 7: an avenue and a street can share their number.
    expect(completeAddress('Avenida 5 #55, Miramar', { street: 'Calle 5 e/ 2 y 4' })).toBe('Avenida 5 #55, Calle 5 e/ 2 y 4, Miramar');
    expect(completeAddress('Avenida 5, Miramar', { street: 'Calle 5 e/ 2 y 4' })).toBe('Avenida 5, Calle 5 e/ 2 y 4, Miramar');
    expect(completeAddress('Avenida 5, Miramar', { street: 'Avenida 5 e/ Calle 5 y Calle 7' })).toBe('Avenida 5 e/ Calle 5 y Calle 7, Miramar');
  });

  it('does not write twice a part that is, letter by letter, the start of the line', () => {
    expect(completeAddress('Calle 23, Vedado', { street: 'Calle 23 e/ Calle L y Calle M' })).toBe('Calle 23 e/ Calle L y Calle M, Vedado');
    expect(completeAddress('23, Vedado', { street: 'Calle 23 e/ Calle L y Calle M' })).toBe('23, Calle 23 e/ Calle L y Calle M, Vedado');
    expect(completeAddress('Calle 2, Vedado', { street: 'Calle 23 e/ Calle L y Calle M' })).toBe('Calle 2, Calle 23 e/ Calle L y Calle M, Vedado');
  });

  it('a zone gets the line in front', () => {
    expect(completeAddress('Vedado, La Habana', LINEA)).toBe('Línea y Avenida de los Presidentes (Calle G), Vedado, La Habana');
  });

  it('adds the municipality only when the address names no place, or just the province', () => {
    expect(completeAddress('Neptuno 556, Centro Habana', OBISPO)).toBe('Neptuno 556, Obispo e/ Cuba y San Ignacio, Centro Habana');
    expect(completeAddress('Martí 12, Camagüey', { street: 'Martí y Maceo', municipality: 'Camagüey', province: 'Camagüey' })).toBe('Martí 12, Martí y Maceo, Camagüey');
    expect(completeAddress('Martí', { street: 'Martí y Maceo', municipality: 'Camagüey', province: 'Camagüey' })).toBe('Martí y Maceo, Camagüey');
  });

  it('leaves an address that already has a corner or a block, in any part', () => {
    for (const address of [
      'Cafetería La Pelota, Calle 23 #104, Calle 23 e/ Calle L y Calle M, Plaza de la Revolución', '23 No. 1206 e/ 12 y 14, Vedado', '23 y 12, Vedado',
      'Hotel Nacional, Calle 21 y O',
    ]) expect(completeAddress(address, OBISPO), address).toBe(address);
  });

  it('a line without a corner, or no line, adds nothing', () => {
    for (const line of [null, undefined, { street: '' }, { street: '', municipality: 'Cerro', province: 'La Habana' }, { street: 'Calle Martí', municipality: 'Baracoa' }]) {
      expect(completeAddress('Calle Cuba #402, La Habana', line)).toBe('Calle Cuba #402, La Habana');
    }
    // The server still finds the corner of these two; a bare town would be kept as the address.
    expect(completeAddress('Cerca de Baracoa', { street: '', municipality: 'Baracoa' })).toBe('Cerca de Baracoa');
    expect(completeAddress('20.35000, -74.50000', null)).toBe('20.35000, -74.50000');
  });

  it('replaces only the stand-in for a point without a street', () => {
    const line = 'Línea y Avenida de los Presidentes (Calle G), Plaza de la Revolución';
    for (const standIn of ['Cerca de Universidad de La Habana', '23.13860, -82.39820', '']) expect(completeAddress(standIn, LINEA)).toBe(line);
    expect(completeAddress('Cerca de Baracoa', { street: 'Calle Martí', municipality: 'Baracoa', province: 'Guantánamo' })).toBe('Calle Martí, Baracoa, Guantánamo');
  });
});

describe('pickedLabel', () => {
  it('a venue keeps its name and its own number, whatever the name looks like', () => {
    for (const displayName of ['212 Cafe', "304 O'Reilly", '18 Plantas', 'Pan y Canela', 'Café Entre Amigos', '23 y 12', 'Calle Obispo Bar', 'Vedado', 'Cuba']) {
      const item = { displayName, address: 'Calle Obispo #55, La Habana' };
      expect(pickedLabel(item)).toBe(`${displayName}, Calle Obispo #55, La Habana`);
      expect(pickedLabel(item, OBISPO)).toBe(`${displayName}, Calle Obispo #55, Obispo e/ Cuba y San Ignacio, La Habana Vieja, La Habana`);
    }
  });

  it('a name that starts its own address is not written twice', () => {
    expect(pickedLabel({ displayName: 'Vedado', address: 'Vedado, La Habana' })).toBe('Vedado, La Habana');
    expect(pickedLabel({ displayName: 'Calle Cuba #402', address: 'Calle Cuba #402, La Habana' })).toBe('Calle Cuba #402, La Habana');
    expect(pickedLabel({ displayName: 'Calle 23', address: 'Calle 23 e/ L y M, Vedado' })).toBe('Calle 23 e/ L y M, Vedado');
    expect(pickedLabel({ address: 'Calle 23' })).toBe('Calle 23');
    // Sharing the first letters is not being the same.
    expect(pickedLabel({ displayName: 'Cuba', address: 'Cubanacán, La Habana' })).toBe('Cuba, Cubanacán, La Habana');
    expect(ownName({ displayName: '402 Cuba', address: '402 Cuba, La Habana, Cuba' })).toBe('');
  });

  it('a venue without a street is near its town until the line arrives', () => {
    const item = { displayName: 'Finca El Mangal', address: 'Cerca de Baracoa' };
    expect(pickedLabel(item)).toBe('Finca El Mangal, cerca de Baracoa');
    expect(pickedLabel(item, { street: 'Martí y Maceo', municipality: 'Baracoa' })).toBe('Finca El Mangal, Martí y Maceo, Baracoa');
    expect(pickedLabel({ displayName: 'Finca El Mangal', address: '' })).toBe('Finca El Mangal');
  });

  // Names and addresses as they are in our places and in Google's answers.
  it('every word picked is still there, in order, and every other word comes from the line', () => {
    const NAMES = ['', '212 Cafe', '18 Plantas', '1910 Restaurante & Bar', '10 de Octubre y Josefina', '209 Tejadillo', '508 San José', '1 y +', '12 Plantas', '1830',
      'Banco Popular de Ahorro, Cuba', '231 21025 Habana', '28 d mar, Miramar, La Habana. Cuba', 'Hotel Boutique Malecón 663', 'Carlos III'];
    const ADDRESSES = ['143 Mártires, Holguín', '18 Plantas, Avenida XX Aniversario, Holguín', '161 Neptuno, La Habana', 'Obispo', 'Obispo 55', 'Calle Obispo #55A, La Habana',
      'Avenida 51 No. 12207, Marianao', '98 No. 703 bajos entre 7ma y 7ma A, Playa', 'Calle 264 Entre 269 Y, 283 Carr. del Wajay, La Habana', '42 Carr. Central de Cuba, La Habana',
      'Avenida 31 #4206 e, 42 y 44 Avenida 31, La Habana', '17 (Avenida Casablanca)', 'La Habana', 'Edificio 12 Apto 4, Alamar', 'Cubanacán'];
    const words = (s: string) => s.split(/[\s,]+/).filter(Boolean);
    for (const displayName of NAMES) {
      for (const address of ADDRESSES) {
        for (const line of [OBISPO, LINEA, { street: 'Neptuno e/ Galiano y Águila', municipality: 'Centro Habana', province: 'La Habana' }]) {
          const picked = words(pickedLabel({ displayName, address }));
          const fromLine = new Set(words(`${line.street}, ${line.municipality}, ${'province' in line ? line.province : ''}`));
          const label = pickedLabel({ displayName, address }, line);
          let next = 0;
          const added = words(label).filter((w) => (w === picked[next] ? (next++, false) : true));
          expect(next, `${displayName} | ${address} → ${label}`).toBe(picked.length);
          expect(added.filter((w) => !fromLine.has(w)), label).toEqual([]);
        }
      }
    }
  });
});
