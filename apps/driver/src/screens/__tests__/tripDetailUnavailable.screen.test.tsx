// The detail of a trip (app/trip/[id].tsx) when there is nothing to show. A read that failed said
// "Viaje no encontrado", with a loose "← Volver" on another background and no way to try again.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { router } from 'expo-router';
import { getButton, getByText, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { tr } from '@tricigo/screen-test/i18n';
import TripDetailScreen from '../../../app/trip/[id]';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null }));

const RIDE_ID = '10200000-0000-4000-8000-000000000471';
const RIDE = {
  id: RIDE_ID, driver_id: null, status: 'canceled', payment_method: 'cash', service_type: 'triciclo_basico',
  pickup_address: 'El Capitolio', dropoff_address: '23 y 12, Vedado', estimated_fare_cup: 2240, final_fare_cup: null,
  discount_amount_cup: 0, estimated_distance_m: 3200, estimated_duration_s: 1920, created_at: '2026-12-10T03:50:00Z',
};
const word = (key: string) => tr(`trip.${key}`, { ns: 'driver' });
const RETRY = tr('retry');
const reads = () => backend.requests.filter((req) => req.path.startsWith('/rest/v1/rides?')).length;
let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  await backend.signIn({ id: 'd0000000-0000-4000-8000-000000000471' });
  setSearchParams({ id: RIDE_ID });
});

describe('a trip that cannot be shown', { timeout: 30_000 }, () => {
  it('says it could not load when the server did not answer, and Reintentar brings it', async () => {
    let online = false;
    backend.onPath('/rest/v1/rides', (req) => {
      if (!online) throw new TypeError('Network request failed');
      return restRowsResponse(req, [RIDE]);
    });
    await renderScreen(TripDetailScreen);

    await waitFor(() => getByText(word('unavailable_title')));
    expect(screenText()).toContain(word('trip_detail'));
    expect(screenText()).not.toContain(word('not_found'));

    // Still without a connection: the notice stays, and the page is not emptied.
    const before = reads();
    await press(getButton(RETRY));
    await waitFor(() => { expect(reads()).toBeGreaterThan(before); getButton(RETRY); });
    expect(screenText()).toContain(word('unavailable_title'));

    online = true;
    await press(getButton(RETRY));
    await waitFor(() => getByText('El Capitolio'));
    expect(screenText()).not.toContain(word('unavailable_title'));
  });

  it('says it is not there when the server answered without it, with no Reintentar', async () => {
    await renderScreen(TripDetailScreen);

    await waitFor(() => getByText(word('not_found')));
    expect(screenText()).toContain(word('trip_detail'));
    expect(queryAllButtons(RETRY)).toHaveLength(0);
    await press(getButton(tr('back')));
    expect(router.back).toHaveBeenCalledTimes(1);
  });

  it('a broken link is a trip that is not there', async () => {
    backend.onPath('/rest/v1/rides', () => json({ code: '22P02', message: 'invalid input syntax for type uuid' }, { status: 400 }));
    await renderScreen(TripDetailScreen);

    await waitFor(() => getByText(word('not_found')));
    expect(queryAllButtons(RETRY)).toHaveLength(0);
  });
});
