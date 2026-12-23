// TG-359. A delivery at the pickup, reopened while the saved proof is still being read
// (or the read failed): the sheet opens at half height, so the notice and «Reintentar»
// have to sit in the pinned action slot, not further down in the content.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { rideService } from '@tricigo/api';
import { getButton, isDisabled, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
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

async function mount(answer: (req: FakeRequest) => Response | Promise<Response>) {
  useDriverStore.setState({ profile: { id: 'driver-1', user_id: 'user-1' } as DriverProfile });
  useDriverRideStore.getState().reset();
  useDriverRideStore.setState({
    activeTrip: {
      id: rideId, driver_id: 'driver-1', customer_id: 'customer-1',
      status: 'arrived_at_pickup', ride_mode: 'cargo', service_type: 'mensajeria', payment_method: 'cash',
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
