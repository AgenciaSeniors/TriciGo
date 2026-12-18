// TG-12 item 7. Each mount starts with a restored cargo ride and no local
// photo flags. The real trip view fetches saved proof for the photo sheet.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { rideService } from '@tricigo/api';
import { getButton, isDisabled, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { networkAttempts } from '@tricigo/screen-test/network';
import type { DriverProfile, Ride } from '@tricigo/types';
import { DriverTripView } from '@/components/DriverTripView';
import type { DeliveryProofRow } from '@/lib/deliveryProof';
import { useDriverRideStore } from '@/stores/ride.store';
import { useDriverStore } from '@/stores/driver.store';
import { useLocationStore } from '@/stores/location.store';

vi.mock('expo-speech', () => ({ speak: vi.fn(), stop: vi.fn(async () => undefined) }));
vi.mock('@react-native-community/netinfo', () => ({
  default: { addEventListener: () => () => {}, fetch: async () => ({ isConnected: true }) },
}));
vi.mock('@/components/trip/TripSheetViewport', () => ({ TripSheetViewport: () => null }));
vi.mock('@/hooks/useDriverRide', () => ({
  requestTripSync: vi.fn(),
  useDriverRideActions: () => ({ advanceStatus: vi.fn(), cancelTrip: vi.fn(), isAdvancing: false }),
}));

const trip = (key: string) => tr(`trip.${key}`, { ns: 'driver' });
const pickup = { pickup_photo_url: 'https://example.invalid/pickup.jpg' };
const verified = { delivery_otp_validated_at: '2026-12-18T12:00:00Z' };
const delivered = { delivery_photo_url: 'https://example.invalid/delivery.jpg' };

afterEach(() => { vi.restoreAllMocks(); });

async function reopen(status: 'arrived_at_pickup' | 'in_progress', proof: DeliveryProofRow) {
  const ride = {
    id: '11111111-1111-4111-8111-111111111111', driver_id: 'driver-1', customer_id: 'customer-1',
    status, ride_mode: 'cargo', service_type: 'mensajeria', payment_method: 'cash',
    pickup_address: 'Recogida', pickup_location: { latitude: 23.13, longitude: -82.38 },
    dropoff_address: 'Destino', dropoff_location: { latitude: 23.13, longitude: -82.35 },
    estimated_fare_cup: 2500, estimated_distance_m: 3000,
  } as Ride;
  useDriverStore.setState({ profile: { id: ride.driver_id, user_id: 'user-1' } as DriverProfile });
  useDriverRideStore.getState().reset();
  useDriverRideStore.setState({ activeTrip: ride });
  useLocationStore.setState({ latitude: null, longitude: null, heading: null });

  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  const detailsPath = '/rest/v1/rpc/get_delivery_details_for_ride';
  backend.onPath(detailsPath, () => json([{
    ride_id: ride.id, package_description: 'Paquete de prueba', recipient_name: 'Destino QA',
    recipient_phone: '', pickup_photo_url: null, delivery_otp_validated_at: null, delivery_photo_url: null,
    ...proof,
  }]));
  // A channel without a live subscription keeps the waypoint listener offline.
  vi.spyOn(rideService, 'subscribeToWaypoints').mockReturnValue(backend.client.channel('test-stops'));

  await renderScreen(DriverTripView);
  // The empty sheet can appear before the read finishes. Wait for the server row.
  await waitFor(() => expect(screenText()).toContain('Paquete de prueba'));
  expect(backend.requests.find((r) => r.path === detailsPath)?.body).toEqual({ p_ride_id: ride.id });
  expect(backend.requests.some((r) => /validate_delivery_otp|upload-delivery-photo/.test(r.path))).toBe(false);
  expect(networkAttempts()).toEqual([]);
}

describe('reopening a delivery (TG-12)', () => {
  it('requires the missing pickup photo before starting', async () => {
    await reopen('arrived_at_pickup', {});
    expect(screenText()).toContain(trip('pickup_photo_title'));
    expect(isDisabled(getButton(trip('take_delivery_photo')))).toBe(false);
    expect(queryAllButtons(trip('action_start'))).toHaveLength(0);
  });

  it('offers Start when the server has the pickup photo', async () => {
    await reopen('arrived_at_pickup', pickup);
    expect(screenText()).not.toContain(trip('pickup_photo_title'));
    expect(isDisabled(getButton(trip('action_start')))).toBe(false);
  });

  it.each([null, delivered.delivery_photo_url])('still requires the code with delivery photo %s', async (url) => {
    await reopen('in_progress', { ...pickup, delivery_photo_url: url });
    expect(screenText()).toContain(trip('otp_request_title'));
    expect(isDisabled(getButton(trip('validate_otp')))).toBe(true);
    expect(queryAllButtons(trip('take_delivery_photo'))).toHaveLength(0);
    expect(queryAllButtons(trip('action_arrived_destination'))).toHaveLength(0);
  });

  it('goes straight to the delivery photo when the code is already validated', async () => {
    await reopen('in_progress', { ...pickup, ...verified });
    expect(screenText()).toContain(trip('otp_validated'));
    expect(queryAllButtons(trip('validate_otp'))).toHaveLength(0);
    expect(isDisabled(getButton(trip('take_delivery_photo')))).toBe(false);
    expect(queryAllButtons(trip('action_arrived_destination'))).toHaveLength(0);
  });

  it('offers arrival with both the validated code and the delivery photo', async () => {
    await reopen('in_progress', { ...pickup, ...verified, ...delivered });
    expect(screenText()).not.toContain(trip('delivery_photo_title'));
    expect(queryAllButtons(trip('validate_otp'))).toHaveLength(0);
    expect(isDisabled(getButton(trip('action_arrived_destination')))).toBe(false);
  });
});
