// The ride in words, for whoever does not see the map (TG-8).

import { describe, expect, it } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { rideInWords, type RideInWords } from '../rideText';

const PICKUP = { latitude: 23.13, longitude: -82.38 };
const from = (north: number, east: number) => ({ latitude: PICKUP.latitude + north * 0.01, longitude: PICKUP.longitude + east * 0.01 });
const ride: RideInWords = { scene: 'approach', driver: from(1, 1), pickup: PICKUP, leftM: 1234, minutes: 4 };
const say = (over: Partial<RideInWords> = {}, lang = 'es') => rideInWords({ ...ride, ...over }, i18n.getFixedT(lang) as never);

describe('in Spanish', () => {
  it('says how far the driver is, to which side of the pickup, and how long it takes', () => {
    expect(say()).toBe('El conductor está a 1.2 km de la recogida, al noreste. Llega en unos 4 min.');
    expect(say({ minutes: null })).toBe('El conductor está a 1.2 km de la recogida, al noreste.');
  });

  it.each([
    [1, 0, 'al norte'], [1, 1, 'al noreste'], [0, 1, 'al este'], [-1, 1, 'al sureste'],
    [-1, 0, 'al sur'], [-1, -1, 'al suroeste'], [0, -1, 'al oeste'], [1, -1, 'al noroeste'],
  ])('%s north, %s east is %s', (north, east, way) => {
    expect(say({ driver: from(north, east) })).toContain(`de la recogida, ${way}.`);
  });

  it('counts in steps of 50 m, and never says 0', () => {
    expect(say({ leftM: 872, minutes: null })).toContain('a 850 m de');
    expect(say({ leftM: 3, minutes: null })).toContain('a 50 m de');
  });

  it('on the way, what is left of the trip', () => {
    expect(say({ scene: 'trip', leftM: 2600, minutes: 9 })).toBe('Faltan 2.6 km para llegar al destino, unos 9 min.');
    expect(say({ scene: 'trip', leftM: 2600, minutes: null })).toBe('Faltan 2.6 km para llegar al destino.');
  });

  it('when the driver is there, and when nobody knows where they are', () => {
    expect(say({ scene: 'at_pickup' })).toBe('El conductor está en la recogida.');
    expect(say({ scene: 'at_dropoff' })).toBe('El vehículo está en el destino.');
    expect(say({ scene: 'approach', driver: null })).toBe('Esperando la ubicación del conductor...');
    expect(say({ scene: 'waiting' })).toBe('Esperando la ubicación del conductor...');
  });
});

it.each(['en', 'pt'])('in %s, nothing stays in Spanish', (lang) => {
  const all = [say({}, lang), say({ minutes: null }, lang), say({ scene: 'trip' }, lang), say({ scene: 'trip', minutes: null }, lang), say({ scene: 'at_pickup' }, lang), say({ scene: 'at_dropoff' }, lang), say({ scene: 'waiting' }, lang)];
  const spanish = [say(), say({ minutes: null }), say({ scene: 'trip' }), say({ scene: 'trip', minutes: null }), say({ scene: 'at_pickup' }), say({ scene: 'at_dropoff' }), say({ scene: 'waiting' })];
  all.forEach((text, i) => {
    expect(text).not.toBe(spanish[i]);
    expect(text).not.toMatch(/\{\{|map\./);
  });
});
