// ============================================================
// TG-105: the pin picker's address bar never shows a raw coordinate. A point
// with no resolved address reads "Punto en el mapa" and that text is marked
// `unresolved`, so it never becomes the confirmed address.
// ============================================================

import { describe, expect, it } from 'vitest';
import { toDisplay } from '@/components/ConfirmLocationScreen';

describe('toDisplay (picker address bar)', () => {
  it('no geocode result: says there is no address, not the coordinate', () => {
    expect(toDisplay(null, 'Punto en el mapa')).toEqual({ line2: 'Punto en el mapa', unresolved: true });
  });

  it('a POI with no street: the POI, and the placeholder marked unresolved', () => {
    expect(toDisplay({ poiName: 'Coppelia', street: '', source: 'poi_only' }, 'Punto en el mapa'))
      .toEqual({ line1: 'Coppelia', line2: 'Punto en el mapa', unresolved: true });
  });

  it('a street line is shown as it is', () => {
    expect(toDisplay({ street: 'Línea y Avenida de los Presidentes (Calle G)', municipality: 'Plaza de la Revolución', source: 'cross_streets' }, 'Punto en el mapa'))
      .toEqual({ line1: undefined, line2: 'Línea y Avenida de los Presidentes (Calle G), Plaza de la Revolución' });
  });
});
