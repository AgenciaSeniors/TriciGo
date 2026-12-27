// TG-102: the notice at the end of a ride said "$2500 CUP — Tricicoin" on a ride paid
// with TriciCoin, and "mixed", in English, on a mixed one.
import { beforeEach, expect, it, vi } from 'vitest';
import Toast from 'react-native-toast-message';
import { i18n } from '@tricigo/i18n';
import type { Ride } from '@tricigo/types';
import { fireRideStatusEffects } from '../rideStatusEffects';

const show = vi.mocked(Toast.show);

function finished(over: Partial<Ride>) {
  show.mockClear();
  fireRideStatusEffects('in_progress', {
    id: 'ride-1', status: 'completed', service_type: 'triciclo_basico', driver_id: 'driver-1', final_fare_cup: 2500, final_fare_trc: 2500, ...over,
  } as Ride);
  expect(show).toHaveBeenCalledTimes(1);
  return show.mock.calls[0]![0].text2;
}

beforeEach(async () => { await i18n.changeLanguage('es'); });

it.each([
  ['cash', '2,500 CUP · Efectivo', '2,500 CUP · Cash', '2,500 CUP · Dinheiro'],
  ['tricicoin', '2,500 TriciCoin', '2,500 TriciCoin', '2,500 TriciCoin'],
  ['mixed', '2,500 CUP · TriciCoin y efectivo', '2,500 CUP · TriciCoin and cash', '2,500 CUP · TriciCoin e dinheiro'],
  ['corporate', '2,500 CUP · Corporativo', '2,500 CUP · Corporate', '2,500 CUP · Corporativo'],
  ['tropipay', '2,500 CUP', '2,500 CUP', '2,500 CUP'],
])('a ride paid with %s', async (method, es, en, pt) => {
  const ride = { payment_method: method } as Partial<Ride>;
  expect(finished(ride)).toBe(es);
  await i18n.changeLanguage('en');
  expect(finished(ride)).toBe(en);
  await i18n.changeLanguage('pt');
  expect(finished(ride)).toBe(pt);
});

it('a split ride says it is the total of the ride', () => {
  expect(finished({ payment_method: 'tricicoin', is_split: true })).toBe('Total del viaje: 2,500 CUP');
});

it('says the pesos, never the cents of an old TriciCoin column', () => {
  expect(finished({ payment_method: 'tricicoin', final_fare_cup: 4268, final_fare_trc: 435 })).toBe('4,268 TriciCoin');
});
