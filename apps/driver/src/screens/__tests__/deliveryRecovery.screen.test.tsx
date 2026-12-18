// TG-12 item 7. Each mount starts with a restored cargo ride and no local
// photo flags. The real trip view fetches saved proof for the photo sheet.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { rideService } from '@tricigo/api';
import { getButton, isDisabled, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeRequest } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { networkAttempts } from '@tricigo/screen-test/network';
import type { DriverProfile, Ride } from '@tricigo/types';
import { DriverTripView } from '@/components/DriverTripView';
import type { DeliveryProofRow } from '@/lib/deliveryProof';
import { useDriverRideStore } from '@/stores/ride.store';
import { useDriverStore } from '@/stores/driver.store';
import { useLocationStore } from '@/stores/location.store';

vi.mock('expo-speech', () => ({ speak: vi.fn(), stop: vi.fn(async () => undefined) }));
vi.mock('@/components/trip/TripSheetViewport', () => ({ TripSheetViewport: () => null }));
const { advanceStatus } = vi.hoisted(() => ({ advanceStatus: vi.fn() }));
vi.mock('@/hooks/useDriverRide', () => ({
  requestTripSync: vi.fn(),
  useDriverRideActions: () => ({ advanceStatus, cancelTrip: vi.fn(), isAdvancing: false }),
}));

const trip = (key: string) => tr(`trip.${key}`, { ns: 'driver' });
const pickup = { pickup_photo_url: 'https://example.invalid/pickup.jpg' };
const verified = { delivery_otp_validated_at: '2026-12-18T12:00:00Z' };
const delivered = { delivery_photo_url: 'https://example.invalid/delivery.jpg' };

afterEach(() => { vi.restoreAllMocks(); advanceStatus.mockReset(); });

const rideId = '11111111-1111-4111-8111-111111111111';
const detailsPath = '/rest/v1/rpc/get_delivery_details_for_ride';
const row = (id: string, proof: DeliveryProofRow) => ({
  ride_id: id, package_description: 'Paquete de prueba', recipient_name: 'Destino QA',
  recipient_phone: '', pickup_photo_url: null, delivery_otp_validated_at: null, delivery_photo_url: null,
  ...proof,
});

function cargoRide(status: 'arrived_at_pickup' | 'in_progress', id = rideId) {
  return {
    id, driver_id: 'driver-1', customer_id: 'customer-1',
    status, ride_mode: 'cargo', service_type: 'mensajeria', payment_method: 'cash',
    pickup_address: 'Recogida', pickup_location: { latitude: 23.13, longitude: -82.38 },
    dropoff_address: 'Destino', dropoff_location: { latitude: 23.13, longitude: -82.35 },
    estimated_fare_cup: 2500, estimated_distance_m: 3000,
  } as Ride;
}

/** Mounts a restored cargo ride whose details read answers with `answer`. */
async function mount(
  status: 'arrived_at_pickup' | 'in_progress',
  answer: (req: FakeRequest) => Response | Promise<Response>,
) {
  const ride = cargoRide(status);
  useDriverStore.setState({ profile: { id: ride.driver_id, user_id: 'user-1' } as DriverProfile });
  useDriverRideStore.getState().reset();
  useDriverRideStore.setState({ activeTrip: ride });
  useLocationStore.setState({ latitude: null, longitude: null, heading: null });

  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath(detailsPath, answer);
  // A channel without a live subscription keeps the waypoint listener offline.
  vi.spyOn(rideService, 'subscribeToWaypoints').mockReturnValue(backend.client.channel('test-stops'));
  await renderScreen(DriverTripView);
  return { ride, backend };
}

async function reopen(status: 'arrived_at_pickup' | 'in_progress', proof: DeliveryProofRow) {
  const { ride, backend } = await mount(status, () => json([row(rideId, proof)]));
  // The empty sheet can appear before the read finishes. Wait for the server row.
  await waitFor(() => expect(screenText()).toContain('Paquete de prueba'));
  expect(backend.requests.find((r) => r.path === detailsPath)?.body).toEqual({ p_ride_id: ride.id });
  expect(backend.requests.some((r) => /validate_delivery_otp|upload-delivery-photo/.test(r.path))).toBe(false);
  expect(networkAttempts()).toEqual([]);
}

/** No proof step, primary action, upload, code check or ride transition is offered. */
function expectNoProofStep(backend: { requests: FakeRequest[] }) {
  for (const key of ['take_delivery_photo', 'validate_otp', 'action_start', 'action_arrived_destination']) {
    expect(queryAllButtons(trip(key))).toHaveLength(0);
  }
  expect(backend.requests.some((r) => /validate_delivery_otp|upload-delivery-photo|update_ride_status/.test(r.path))).toBe(false);
  expect(advanceStatus).not.toHaveBeenCalled();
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

// TG-172: an unresolved or failed read was treated as "no proof saved", so the
// screen asked again for a photo or a code the server already had.
describe('TG-172 pending read', () => {
  async function pending(status: 'arrived_at_pickup' | 'in_progress', proof: DeliveryProofRow) {
    let finish!: () => void;
    const { backend } = await mount(status, () => new Promise<Response>((resolve) => {
      finish = () => resolve(json([row(rideId, proof)]));
    }));
    await waitFor(() => expect(finish).toBeTypeOf('function'));
    expect(screenText()).toContain(trip('delivery_proof_loading'));
    expectNoProofStep(backend);
    await act(async () => { finish(); });
    await waitFor(() => expect(screenText()).toContain('Paquete de prueba'));
    expect(screenText()).not.toContain(trip('delivery_proof_loading'));
    return backend;
  }

  it('hides the pickup button until the saved photo is known', async () => {
    await pending('arrived_at_pickup', pickup);
    expect(queryAllButtons(trip('take_delivery_photo'))).toHaveLength(0);
    expect(isDisabled(getButton(trip('action_start')))).toBe(false);
  });

  it('hides code entry after verification', async () => {
    await pending('in_progress', { ...pickup, ...verified });
    expect(queryAllButtons(trip('validate_otp'))).toHaveLength(0);
    expect(isDisabled(getButton(trip('take_delivery_photo')))).toBe(false);
  });

  it('hides code entry after delivery', async () => {
    await pending('in_progress', { ...pickup, ...verified, ...delivered });
    expect(queryAllButtons(trip('validate_otp'))).toHaveLength(0);
    expect(isDisabled(getButton(trip('action_arrived_destination')))).toBe(false);
  });

  it('still asks for a missing pickup photo once the read answers', async () => {
    await pending('arrived_at_pickup', {});
    expect(isDisabled(getButton(trip('take_delivery_photo')))).toBe(false);
    expect(queryAllButtons(trip('action_start'))).toHaveLength(0);
  });
});

describe('TG-172 failed read', () => {
  async function failThenRetry(status: 'arrived_at_pickup' | 'in_progress', proof: DeliveryProofRow) {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let healthy = false;
    const { backend } = await mount(status, () => (healthy
      ? json([row(rideId, proof)])
      : json({ message: 'Offline QA' }, { status: 503 })));
    await waitFor(() => expect(error).toHaveBeenCalledWith(
      '[DriverTripView] Failed to load delivery details', 'Offline QA',
    ));
    await waitFor(() => expect(screenText()).toContain(trip('delivery_proof_failed')));
    expectNoProofStep(backend);
    const reads = () => backend.requests.filter((r) => r.path === detailsPath).length;
    expect(reads()).toBe(1);
    healthy = true;
    await press(getButton(tr('common.retry', { ns: 'driver' })));
    await waitFor(() => expect(screenText()).toContain('Paquete de prueba'));
    expect(reads()).toBe(2);
    expect(backend.requests.some((r) => /validate_delivery_otp|upload-delivery-photo|update_ride_status/.test(r.path))).toBe(false);
    expect(advanceStatus).not.toHaveBeenCalled();
  }

  it('hides the pickup button and offers a retry', async () => {
    await failThenRetry('arrived_at_pickup', pickup);
    expect(queryAllButtons(trip('take_delivery_photo'))).toHaveLength(0);
    expect(isDisabled(getButton(trip('action_start')))).toBe(false);
  });

  it('hides code entry and offers a retry', async () => {
    await failThenRetry('in_progress', { ...pickup, ...verified });
    expect(queryAllButtons(trip('validate_otp'))).toHaveLength(0);
    expect(isDisabled(getButton(trip('take_delivery_photo')))).toBe(false);
  });
});

describe('TG-172 ride change', () => {
  it('ignores a late answer for the previous ride', async () => {
    const secondId = '22222222-2222-4222-8222-222222222222';
    const finishers = new Map<string, () => void>();
    const { backend } = await mount('arrived_at_pickup', (req) => new Promise<Response>((resolve) => {
      const id = (req.body as { p_ride_id: string }).p_ride_id;
      // The first ride has its pickup photo; the second does not.
      finishers.set(id, () => resolve(json([row(id, id === rideId ? pickup : {})])));
    }));
    await waitFor(() => expect(finishers.has(rideId)).toBe(true));
    await act(async () => { useDriverRideStore.setState({ activeTrip: cargoRide('arrived_at_pickup', secondId) }); });
    await waitFor(() => expect(finishers.has(secondId)).toBe(true));
    await act(async () => { finishers.get(rideId)!(); });
    // The first ride's photo must not count for the second ride.
    expect(screenText()).toContain(trip('delivery_proof_loading'));
    expectNoProofStep(backend);
    await act(async () => { finishers.get(secondId)!(); });
    await waitFor(() => expect(isDisabled(getButton(trip('take_delivery_photo')))).toBe(false));
    expect(queryAllButtons(trip('action_start'))).toHaveLength(0);
  });
});
