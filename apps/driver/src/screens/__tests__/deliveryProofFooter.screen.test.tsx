// TG-359. A delivery at the pickup, reopened while the saved proof is still being read
// (or the read failed): the sheet opens at half height, so the notice and «Reintentar»
// have to sit in the pinned action slot, not further down in the content.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { rideService } from '@tricigo/api';
import { getButton, isDisabled, press, queryAllButtons, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeRequest } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import type { DriverProfile, Ride } from '@tricigo/types';
import { DriverTripView } from '@/components/DriverTripView';
import { useDriverRideStore } from '@/stores/ride.store';
import { useDriverStore } from '@/stores/driver.store';
import { useLocationStore } from '@/stores/location.store';

vi.mock('expo-speech', () => ({ speak: vi.fn(), stop: vi.fn(async () => undefined) }));
vi.mock('@/components/trip/TripSheetViewport', () => ({ TripSheetViewport: () => null }));
vi.mock('@/hooks/useDriverRide', () => ({
  requestTripSync: vi.fn(),
  useDriverRideActions: () => ({ advanceStatus: vi.fn(), cancelTrip: vi.fn(), isAdvancing: false }),
}));

afterEach(() => { vi.restoreAllMocks(); });

const trip = (key: string) => tr(`trip.${key}`, { ns: 'driver' });
const rideId = '33333333-3333-4333-8333-333333333333';
const detailsPath = '/rest/v1/rpc/get_delivery_details_for_ride';
const savedRow = [{
  ride_id: rideId, package_description: 'Paquete de prueba', recipient_name: 'Destino QA',
  recipient_phone: '', pickup_photo_url: 'https://example.invalid/pickup.jpg',
  delivery_otp_validated_at: null, delivery_photo_url: null,
}];

const footer = () => document.querySelector('[data-testid="sheet-footer"]');
const footerText = () => footer()?.textContent ?? '';

async function mount(
  answer: (req: FakeRequest) => Response | Promise<Response>,
  status: 'arrived_at_pickup' | 'in_progress' = 'arrived_at_pickup',
) {
  useDriverStore.setState({ profile: { id: 'driver-1', user_id: 'user-1' } as DriverProfile });
  useDriverRideStore.getState().reset();
  useDriverRideStore.setState({
    activeTrip: {
      id: rideId, driver_id: 'driver-1', customer_id: 'customer-1',
      status, ride_mode: 'cargo', service_type: 'mensajeria', payment_method: 'cash',
      pickup_address: 'Recogida', pickup_location: { latitude: 23.13, longitude: -82.38 },
      dropoff_address: 'Destino', dropoff_location: { latitude: 23.13, longitude: -82.35 },
      estimated_fare_cup: 2500, estimated_distance_m: 3000,
    } as Ride,
  });
  useLocationStore.setState({ latitude: null, longitude: null, heading: null });
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath(detailsPath, answer);
  vi.spyOn(rideService, 'subscribeToWaypoints').mockReturnValue(backend.client.channel('test-stops'));
  await renderScreen(DriverTripView);
}

describe('delivery proof read at the pickup (TG-359)', () => {
  it('shows the checking notice in the pinned slot, then «Iniciar viaje»', async () => {
    let finish!: () => void;
    await mount(() => new Promise<Response>((resolve) => { finish = () => resolve(json(savedRow)); }));
    await waitFor(() => expect(finish).toBeTypeOf('function'));
    expect(footerText()).toContain(trip('delivery_proof_loading'));
    await act(async () => { finish(); });
    await waitFor(() => expect(footerText()).toContain(trip('action_start')));
    expect(footerText()).not.toContain(trip('delivery_proof_loading'));
    expect(isDisabled(getButton(trip('action_start')))).toBe(false);
  });

  it('shows the failure and «Reintentar» in the pinned slot, then «Iniciar viaje»', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let healthy = false;
    await mount(() => (healthy ? json(savedRow) : json({ message: 'Offline QA' }, { status: 503 })));
    await waitFor(() => expect(footerText()).toContain(trip('delivery_proof_failed')));
    const retry = getButton(tr('common.retry', { ns: 'driver' }));
    expect(footer()?.contains(retry)).toBe(true);
    healthy = true;
    await press(retry);
    await waitFor(() => expect(footerText()).toContain(trip('action_start')));
    expect(footerText()).not.toContain(trip('delivery_proof_failed'));
  });
});

describe('delivery proof across the last stop (TG-12)', () => {
  const verified = {
    ...savedRow[0],
    delivery_otp_validated_at: '2026-12-18T12:00:00Z',
  };
  const retry = tr('common.retry', { ns: 'driver' });

  async function visitStop() {
    const arrive = tr('trip.arrive_at_stop', { ns: 'driver', n: 1 });
    const depart = tr('trip.depart_from_stop', { ns: 'driver', n: 1 });
    for (const label of [arrive, depart]) {
      await waitFor(() => expect(footerText()).toContain(label));
      expect(footerText()).not.toContain(trip('delivery_proof_loading'));
      expect(footerText()).not.toContain(trip('delivery_proof_failed'));
      expect(queryAllButtons(trip('action_arrived_destination'))).toHaveLength(0);
      await press(getButton(label));
    }
    expect(rideService.arriveAtWaypoint).toHaveBeenCalledWith('stop-1');
    expect(rideService.departFromWaypoint).toHaveBeenCalledWith('stop-1');
  }

  async function reopenWithStop(answer: () => Response | Promise<Response>) {
    vi.spyOn(rideService, 'getRideWaypoints').mockResolvedValue([{
      id: 'stop-1', ride_id: rideId, sort_order: 1, address: 'Parada QA',
      location: { latitude: 23.13, longitude: -82.36 }, created_at: '2026-12-18T11:00:00Z',
    }]);
    vi.spyOn(rideService, 'arriveAtWaypoint').mockResolvedValue(undefined);
    vi.spyOn(rideService, 'departFromWaypoint').mockResolvedValue(undefined);
    await mount(answer, 'in_progress');
  }

  it('pins the pending read after departure, then offers arrival with complete proof', async () => {
    let finish!: () => void;
    await reopenWithStop(() => new Promise<Response>((resolve) => {
      finish = () => resolve(json([{ ...verified, delivery_photo_url: 'https://example.invalid/drop.jpg' }]));
    }));
    await waitFor(() => expect(finish).toBeTypeOf('function'));
    await visitStop();
    expect(footerText()).toContain(trip('delivery_proof_loading'));
    expect(queryAllButtons(trip('validate_otp'))).toHaveLength(0);
    await act(async () => { finish(); });
    await waitFor(() => expect(footerText()).toContain(trip('action_arrived_destination')));
    expect(isDisabled(getButton(trip('action_arrived_destination')))).toBe(false);
    expect(queryAllButtons(trip('take_delivery_photo'))).toHaveLength(0);
  });

  it('pins retry after departure and asks only for the missing delivery photo', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const answer = vi.fn()
      .mockImplementationOnce(() => json({ message: 'Offline QA' }, { status: 503 }))
      .mockImplementation(() => json([verified]));
    await reopenWithStop(answer);
    await waitFor(() => expect(error).toHaveBeenCalledWith(
      '[DriverTripView] Failed to load delivery details', 'Offline QA',
    ));
    await visitStop();
    expect(footerText()).toContain(trip('delivery_proof_failed'));
    expect(footer()?.contains(getButton(retry))).toBe(true);
    expect(answer).toHaveBeenCalledTimes(1);
    await press(getButton(retry));
    await waitFor(() => expect(isDisabled(getButton(trip('take_delivery_photo')))).toBe(false));
    expect(answer).toHaveBeenCalledTimes(2);
    expect(queryAllButtons(retry)).toHaveLength(0);
    expect(queryAllButtons(trip('validate_otp'))).toHaveLength(0);
    expect(queryAllButtons(trip('action_arrived_destination'))).toHaveLength(0);
  });
});
