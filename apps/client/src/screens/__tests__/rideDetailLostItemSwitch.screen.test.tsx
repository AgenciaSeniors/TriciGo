// TG-214/215 review R1: a load started for a ride the screen no longer shows
// must never write the lost item state of the ride it shows now.
import { act, createElement, useState } from 'react';
import { deliveryService } from '@tricigo/api';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { flush, getByText, queryAllByText, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { tr } from '@tricigo/screen-test/i18n';
import type { User } from '@tricigo/types';
import { useAuthStore } from '@/stores/auth.store';
import RideDetailScreen from '../../../app/ride/[id]';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null }));

const rider: User = {
  id: '11111111-1111-4111-8111-111111111111', role: 'customer', full_name: 'Pasajera de prueba',
  phone: null, is_active: true, level: 'bronce', email: null, avatar_url: null,
  preferred_language: 'es', total_rides: 0, total_spent: 0, cancellation_count: 0,
  last_cancellation_at: null, sms_notifications_enabled: false,
  created_at: '2026-12-01T12:00:00Z', updated_at: '2026-12-01T12:00:00Z',
};
const base = {
  customer_id: rider.id, ride_mode: 'passenger', status: 'completed', service_type: 'triciclo_basico',
  pickup_address: 'Origen de prueba', created_at: '2026-12-10T17:00:00Z',
  completed_at: '2026-12-10T17:32:00Z', payment_method: 'cash', estimated_fare_cup: 1000,
  final_fare_cup: 1000, estimated_distance_m: 2000, estimated_duration_s: 800,
};
const rideA = { ...base, id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', dropoff_address: 'Destino del viaje A' };
const rideB = { ...base, id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', dropoff_address: 'Destino del viaje B' };
const placeA = 'Recepción del viaje A';
const placeB = 'Recepción del viaje B';
const label = (key: string) => tr(`lost_found.${key}`, { ns: 'rider' });

let backend: FakeSupabase;
let releaseA: (() => void) | undefined;
let rerender: (() => void) | undefined;

function rideIdOf(path: string): string | null {
  const value = new URLSearchParams(path.split('?')[1]).get(path.startsWith('/rest/v1/rides') ? 'id' : 'ride_id');
  return value?.replace(/^eq\./, '') ?? null;
}

function Host() {
  const [, setTick] = useState(0);
  rerender = () => setTick(n => n + 1);
  return createElement(RideDetailScreen);
}

beforeEach(() => {
  releaseA = undefined;
  useAuthStore.getState().setUser(rider);
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rides', req => restRowsResponse(req, [rideIdOf(req.path) === rideB.id ? rideB : rideA]));
  // Ride A's dispute read hangs until the test releases it; ride B's answers at once.
  backend.onPath('/rest/v1/ride_disputes', req => {
    if (rideIdOf(req.path) !== rideA.id) return emptyRestResponse(req);
    return new Promise<Response>(resolve => { releaseA = () => resolve(emptyRestResponse(req)); });
  });
  backend.onPath('/rest/v1/lost_items', req => {
    const isA = rideIdOf(req.path) === rideA.id;
    return restRowsResponse(req, [{
      ride_id: isA ? rideA.id : rideB.id, reporter_id: rider.id, category: 'keys',
      status: 'return_arranged', driver_found: true, return_location: isA ? placeA : placeB,
    }]);
  });
});

it('keeps the report of the new ride when the old ride\'s load finishes last', async () => {
  setSearchParams({ id: rideA.id });
  await renderScreen(Host);
  await waitFor(() => expect(releaseA).toBeTypeOf('function'));

  setSearchParams({ id: rideB.id });
  await act(async () => { rerender?.(); });
  await waitFor(() => getByText(rideB.dropoff_address));
  await waitFor(() => getByText(placeB));

  releaseA?.();
  await flush();
  await flush();
  await flush();

  expect(getByText(rideB.dropoff_address)).toBeTruthy();
  expect(getByText(label('status_return_arranged'))).toBeTruthy();
  expect(queryAllByText(placeA)).toHaveLength(0);
  expect(getByText(placeB)).toBeTruthy();
  // The old ride's load never even asks for its lost item.
  expect(backend.requests.filter(r => r.path.startsWith('/rest/v1/lost_items') && rideIdOf(r.path) === rideA.id)).toHaveLength(0);
});

afterEach(() => { vi.restoreAllMocks(); });

it.each(['failure', 'empty', 'held', 'success'])('keeps shipment B distinct on %s', async mode => {
  const path = '/rest/v1/rpc/get_delivery_details_for_ride';
  const read = vi.spyOn(deliveryService, 'getDeliveryDetails');
  const seen: string[] = [];
  const nameA = 'Fixture A';
  const nameB = 'Fixture B';
  const text = (name: string) => tr('delivery_trip.delivered_to', { ns: 'rider', name });
  const details = (id: string, name: string) => json([{ ride_id: id, recipient_name: name }]);
  let release: (() => void) | undefined;
  backend.onPath('/rest/v1/ride_disputes', emptyRestResponse);
  backend.onPath('/rest/v1/lost_items', emptyRestResponse);
  backend.onPath('/rest/v1/rides', req => restRowsResponse(req, [{
    ...(rideIdOf(req.path) === rideB.id ? rideB : rideA),
    ride_mode: 'cargo', service_type: 'mensajeria',
  }]));
  backend.onPath(path, req => {
    const id = (req.body as { p_ride_id: string }).p_ride_id;
    seen.push(id);
    if (id === rideA.id) return details(id, nameA);
    if (mode === 'failure') return json({ message: 'offline' }, { status: 503 });
    if (mode === 'empty') return json([]);
    if (mode === 'held') return new Promise<Response>(resolve => {
      release = () => resolve(details(id, nameB));
    });
    return details(id, nameB);
  });
  setSearchParams({ id: rideA.id });
  await renderScreen(Host);
  await waitFor(() => getByText(text(nameA)));

  setSearchParams({ id: rideB.id });
  await act(async () => { rerender?.(); });
  await waitFor(() => getByText(rideB.dropoff_address));
  await waitFor(() => expect(seen).toEqual([rideA.id, rideB.id]));
  if (mode !== 'held') {
    const result = read.mock.results[1]!.value;
    if (mode === 'failure') await expect(result).rejects.toThrow('offline');
    else if (mode === 'empty') await expect(result).resolves.toBeNull();
    else await waitFor(() => getByText(text(nameB)));
  }
  await flush();
  const stale = queryAllByText(text(nameA)).length;
  if (mode === 'held') {
    expect(release).toBeTypeOf('function');
    await act(async () => { release?.(); });
  }
  if (mode === 'success' || mode === 'held') {
    await waitFor(() => getByText(text(nameB)));
    expect(queryAllByText(text(nameA))).toHaveLength(0);
  }
  expect(stale).toBe(0);
});

it('ignores an old response after returning to the same shipment', async () => {
  backend.onPath('/rest/v1/ride_disputes', emptyRestResponse);
  backend.onPath('/rest/v1/lost_items', emptyRestResponse);
  backend.onPath('/rest/v1/rides', req => restRowsResponse(req, [{
    ...(rideIdOf(req.path) === rideB.id ? rideB : rideA), ride_mode: 'cargo', service_type: 'mensajeria',
  }]));
  let finish!: (value: Response) => void;
  let calls = 0;
  backend.onPath('/rest/v1/rpc/get_delivery_details_for_ride', req => {
    if (++calls === 1) return new Promise<Response>(resolve => { finish = resolve; });
    return json([{ ride_id: (req.body as { p_ride_id: string }).p_ride_id, recipient_name: 'Current ' + calls }]);
  });
  const text = (name: string) => tr('delivery_trip.delivered_to', { ns: 'rider', name });
  setSearchParams({ id: rideA.id });
  await renderScreen(Host);
  await waitFor(() => expect(calls).toBe(1));
  for (const [id, name] of [[rideB.id, 'Current 2'], [rideA.id, 'Current 3']] as const) {
    setSearchParams({ id });
    await act(async () => { rerender?.(); });
    await waitFor(() => getByText(text(name)));
  }
  await act(async () => { finish(json([{ ride_id: rideA.id, recipient_name: 'Earlier' }])); });
  await flush();
  expect(queryAllByText(text('Earlier'))).toHaveLength(0);
  expect(getByText(text('Current 3'))).toBeTruthy();
});
