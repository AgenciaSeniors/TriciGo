import { act } from 'react';
import NetInfo from '@react-native-community/netinfo';
import { refocusScreens } from '@tricigo/screen-test/expo-router';

import { beforeEach, expect, it, vi } from 'vitest';
import { flush, getByText, queryAllButtons, queryAllByText, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { tr } from '@tricigo/screen-test/i18n';
import type { User } from '@tricigo/types';
import { useAuthStore } from '@/stores/auth.store';
import RideDetailScreen from '../../../app/ride/[id]';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null }));

const rider: User = {
  id: '11111111-1111-4111-8111-111111111111', role: 'customer', full_name: 'Remitente de prueba',
  phone: null, is_active: true, level: 'bronce', email: null, avatar_url: null,
  preferred_language: 'es', total_rides: 0, total_spent: 0, cancellation_count: 0,
  last_cancellation_at: null, sms_notifications_enabled: false,
  created_at: '2026-12-01T12:00:00Z', updated_at: '2026-12-01T12:00:00Z',
};

const ride = {
  id: '33333333-3333-4333-8333-333333333333', customer_id: rider.id,
  ride_mode: 'cargo', status: 'completed', service_type: 'mensajeria',
  pickup_address: 'Origen de prueba', dropoff_address: 'Destino de prueba',
  created_at: '2026-12-10T17:00:00Z', completed_at: '2026-12-10T17:32:00Z',
  payment_method: 'cash', estimated_fare_cup: 1000, final_fare_cup: 1000,
  estimated_distance_m: 2000, estimated_duration_s: 800,
};

const proof = {
  ride_id: ride.id, recipient_name: 'Destinataria de prueba',
  delivery_otp_validated_at: '2026-12-10T17:28:00Z',
  delivery_photo_url: 'https://example.invalid/entrega.jpg',
  pickup_photo_url: 'https://example.invalid/recogida.jpg',
};
const detailsPath = '/rest/v1/rpc/get_delivery_details_for_ride';
const label = (key: string, params: Record<string, string> = {}) => tr(`delivery_trip.${key}`, { ns: 'rider', ...params });
const recipient = label('delivered_to', { name: proof.recipient_name });
const photo = label('photo_label');
// Confirmation precedes ride completion. Cuba observes UTC−4 in December 2026.
const confirmation = label('code_confirmed_at', { time: '13:28' });
let backend: FakeSupabase;

beforeEach(() => {
  setSearchParams({ id: ride.id });
  useAuthStore.getState().setUser(rider);
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rides', req => restRowsResponse(req, [ride]));
  backend.onPath(detailsPath, () => json([proof]));
});

async function openDetail() {
  const screen = await renderScreen(RideDetailScreen);
  await waitFor(() => getByText(ride.dropoff_address));
  expect(getByText(ride.pickup_address)).toBeTruthy();
  expect(queryAllButtons(tr('delivery.otp_copy', { ns: 'rider' }))).toHaveLength(0);
  expect(screenText()).not.toContain(tr('delivery.share_with_recipient', { ns: 'rider' }));
  return screen;
}

function detailReads() {
  return backend.requests.filter(req => req.path.startsWith(detailsPath)).map(req => req.body);
}

function expectDeliveryPhoto() {
  expect(getByText(photo)).toBeTruthy();
  const image = document.querySelector<HTMLImageElement>(`img[alt="${photo}"]`);
  expect(image?.getAttribute('src')).toBe(proof.delivery_photo_url);
  expect(document.querySelector(`img[src="${proof.pickup_photo_url}"]`)).toBeNull();
}

function expectNoProof() {
  expect(queryAllByText(label('proof_title'))).toHaveLength(0);
  expect(queryAllByText(recipient)).toHaveLength(0);
  expect(queryAllByText(confirmation)).toHaveLength(0);
  expect(queryAllByText(photo)).toHaveLength(0);
}

it('shows the recipient of the selected shipment, local confirmation time and drop-off photo', async () => {
  await openDetail();
  expect(detailReads()).toEqual([{ p_ride_id: ride.id }]);
  expect(getByText(label('proof_title'))).toBeTruthy();
  expect(getByText(recipient)).toBeTruthy();
  expect(getByText(confirmation)).toBeTruthy();
  expectDeliveryPhoto();
});

// TG-43, seen on Android: with the width of its words the hint read "Toca para". It takes the width of the box.
it('the hint under the code of a shipment on its way is as wide as its box', async () => {
  backend.onPath('/rest/v1/rides', req => restRowsResponse(req, [{ ...ride, status: 'in_progress', completed_at: null, final_fare_cup: null }]));
  backend.onPath(detailsPath, () => json([{ ...proof, delivery_otp: '4821', delivery_otp_validated_at: null, delivery_photo_url: null }]));
  await renderScreen(RideDetailScreen);
  await waitFor(() => getByText('4821'));
  const hint = getComputedStyle(getByText(tr('delivery.tap_to_copy', { ns: 'rider' })));
  expect(hint.alignSelf).toBe('stretch');
  expect(hint.textAlign).toBe('center');
});

it('keeps the confirmation time and photo without inventing a recipient', async () => {
  backend.onPath(detailsPath, () => json([{ ...proof, recipient_name: null }]));
  await openDetail();
  expect(screenText()).not.toContain(label('delivered_to', { name: '' }).trim());
  expect(getByText(confirmation)).toBeTruthy();
  expectDeliveryPhoto();
});

it('keeps the recipient when confirmation and photo are missing', async () => {
  backend.onPath(detailsPath, () => json([{ ...proof, delivery_otp_validated_at: null, delivery_photo_url: null }]));
  await openDetail();
  expect(getByText(recipient)).toBeTruthy();
  expect(screenText()).not.toContain(label('code_confirmed_at', { time: '' }).trim());
  expect(queryAllByText(photo)).toHaveLength(0);
  expect(document.querySelector(`img[src="${proof.pickup_photo_url}"]`)).toBeNull();
});

it('keeps the route readable if no delivery row exists', async () => {
  backend.onPath(detailsPath, () => json([]));
  await openDetail();
  expect(detailReads()).toEqual([{ p_ride_id: ride.id }]);
  expectNoProof();
});

it('reopens with the proof after a failed delivery read', async () => {
  backend.onPath(detailsPath, () => json({ message: 'Sin conexión' }, { status: 503 }));
  const screen = await openDetail();
  expectNoProof();
  await screen.unmount();

  backend.onPath(detailsPath, () => json([proof]));
  await openDetail();
  expect(detailReads()).toEqual([{ p_ride_id: ride.id }, { p_ride_id: ride.id }]);
  expect(getByText(recipient)).toBeTruthy();
  expect(getByText(confirmation)).toBeTruthy();
});

it('does not request delivery details for a passenger ride', async () => {
  backend.onPath('/rest/v1/rides', req => restRowsResponse(req, [{
    ...ride, ride_mode: 'passenger', service_type: 'triciclo_basico',
  }]));
  await openDetail();
  expect(detailReads()).toHaveLength(0);
  expectNoProof();
});

it('does not present a canceled shipment as delivered to the intended recipient', async () => {
  backend.onPath('/rest/v1/rides', req => restRowsResponse(req, [{
    ...ride, status: 'canceled', completed_at: null, canceled_at: '2026-12-10T17:12:00Z',
  }]));
  backend.onPath(detailsPath, () => json([{ ...proof, delivery_otp_validated_at: null, delivery_photo_url: null }]));
  await openDetail();
  expectNoProof();
});

it.each(['focus', 'network'])('recovers a failed proof read on %s without reopening', async event => {
  backend.onPath(detailsPath, () => json({ message: 'Sin conexión' }, { status: 503 }));
  await openDetail();
  expectNoProof();
  expect(detailReads()).toEqual([{ p_ride_id: ride.id }]);
  backend.onPath(detailsPath, () => json([proof]));

  if (event === 'focus') {
    await act(async () => { refocusScreens(); });
  } else {
    const listeners = vi.mocked(NetInfo.addEventListener).mock.calls.map(([listener]) => listener);
    expect(listeners.length).toBeGreaterThan(0);
    for (const isConnected of [false, true]) {
      await act(async () => {
        listeners.forEach(fn => fn({ type: 'wifi', isConnected, isInternetReachable: isConnected } as never));
      });
    }
  }
  await flush();
  expect.soft(detailReads()).toHaveLength(2);
  expect.soft(queryAllByText(recipient)).toHaveLength(1);
});

it('coalesces recovery while pending and retries another failure on the next focus', async () => {
  const offline = () => json({ message: 'offline' }, { status: 503 });
  backend.onPath(detailsPath, offline);
  await openDetail();
  let finish!: (value: Response) => void;
  backend.onPath(detailsPath, () => new Promise<Response>(resolve => { finish = resolve; }));
  const focus = () => act(async () => { refocusScreens(); });
  await focus();
  await waitFor(() => expect(detailReads()).toHaveLength(2));
  const listeners = vi.mocked(NetInfo.addEventListener).mock.calls.map(([listener]) => listener);
  for (const isConnected of [false, true]) {
    await act(async () => {
      listeners.forEach(fn => fn({ type: 'wifi', isConnected, isInternetReachable: isConnected } as never));
    });
  }
  expect(detailReads()).toHaveLength(2);
  await act(async () => { finish(offline()); });
  await flush();
  backend.onPath(detailsPath, () => json([proof]));
  await focus();
  await waitFor(() => getByText(recipient));
  await focus();
  expect(detailReads()).toHaveLength(3);
});

it.each([{ rows: [] }, { rows: [{ ...proof, ride_id: 'other' }] }])('does not retry or display absent or mismatched details %#', async ({ rows }) => {
  backend.onPath(detailsPath, () => json(rows));
  await openDetail();
  await act(async () => { refocusScreens(); });
  await flush();
  expectNoProof();
  expect(detailReads()).toHaveLength(1);
});
