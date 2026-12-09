import { describe, expect, it } from 'vitest';
import type { OfferPackage } from '@tricigo/api';
import { formatPackageWeight, offerPackageFacts } from '../offerPackage';

// A t() that shows which key and values were used, so the test pins both.
const t = (key: string, options: Record<string, unknown> = {}) => {
  const { defaultValue: _ignored, ...values } = options;
  const shown = Object.entries(values).map(([k, v]) => `${k}=${v}`).join(',');
  return shown ? `${key}(${shown})` : key;
};

const full: OfferPackage = {
  package_description: 'Caja de libros',
  package_category: 'paquete_pequeno',
  estimated_weight_kg: 3.5,
  package_length_cm: 40,
  package_width_cm: 30,
  package_height_cm: 20,
  client_accompanies: false,
};

describe('offerPackageFacts', () => {
  it('lists what it is, how heavy and how big, in that order', () => {
    expect(offerPackageFacts(full, t, 'es')).toEqual([
      'driver:delivery.cat_paquete_pequeno',
      'driver:delivery.weight_kg(weight=3,5)',
      'driver:delivery.measures_cm(length=40,width=30,height=20)',
    ]);
  });

  it('leaves out what the sender did not give', () => {
    expect(offerPackageFacts({ ...full, package_category: null, estimated_weight_kg: null,
      package_length_cm: null }, t, 'es')).toEqual([]);
  });

  it('needs all three measures to show them', () => {
    expect(offerPackageFacts({ ...full, package_height_cm: null }, t, 'es')).not.toContainEqual(
      expect.stringContaining('measures_cm'),
    );
  });

  it('a weight of 0 is not a weight', () => {
    expect(offerPackageFacts({ ...full, estimated_weight_kg: 0 }, t, 'es')).not.toContainEqual(
      expect.stringContaining('weight_kg'),
    );
  });
});

describe('formatPackageWeight', () => {
  it('uses the decimal mark of the language, with at most one decimal', () => {
    expect(formatPackageWeight(3.5, 'es')).toBe('3,5');
    expect(formatPackageWeight(3.5, 'en')).toBe('3.5');
    expect(formatPackageWeight(2, 'es')).toBe('2');
    expect(formatPackageWeight(1.26, 'es')).toBe('1,3');
  });
});
