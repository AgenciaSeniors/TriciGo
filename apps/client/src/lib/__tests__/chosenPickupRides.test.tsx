import { expect, it } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { hadChosenPickup, noteChosenPickupRide } from '../chosenPickupRides';

// Codex, 13th review, R1: every request is noted, also the refused ones. After six others, "Cambiar a Moto"
// asked again about the pickup of a Moto Deportiva that was still searching.
it('a ride that is still searching is remembered after many other requests', async () => {
  noteChosenPickupRide('moto');
  for (let i = 0; i < 20; i += 1) noteChosenPickupRide(`other-${i}`);
  expect(await hadChosenPickup('moto')).toBe(true);
  expect(await hadChosenPickup('nobody-noted-it')).toBe(false);
  expect(JSON.parse((await AsyncStorage.getItem('@tricigo/chosen_pickup_rides'))!)).toContain('moto');
});
