// ============================================================
// Rider app: "Próximo viaje" on the recurring rides screen (app/profile/recurring-rides.tsx),
// TG-102.
//
// formatNextOccurrence formatted with no time zone, so a phone outside Cuba showed the
// next ride on its own clock: a Wednesday 23:50 ride read "jue, 10 dic, 12:50 p.m." in
// Tokyo and 19:50 in Los Angeles, next to the "23:50" of the schedule. It now uses Cuba's
// clock (cubaTimeZone), where the ride leaves.
//
// recurringRideService and the feature flag hook are the real ones, against a fake
// backend over HTTP. Only the create and edit sheets are replaced.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setDeviceTimeZone } from '@tricigo/screen-test/timeZone';
import { getByText, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import RecurringRidesScreen from '../../../app/profile/recurring-rides';

// The create and edit sheets import the native date picker (Flow source); they are not shown here.
vi.mock('@/components/CreateRecurringRideSheet', () => ({ CreateRecurringRideSheet: () => null }));
vi.mock('@/components/EditRecurringRideSheet', () => ({ EditRecurringRideSheet: () => null }));

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111',
  phone: '+5350000001',
  full_name: 'Pasajera Prueba',
  role: 'customer',
  level: 'bronce',
  is_active: true,
  email: null,
  avatar_url: null,
} as const;

function recurringRide(nextOccurrenceAt: string, timeOfDay: string, daysOfWeek: number[]) {
  return {
    id: '10200000-0000-4000-8000-000000000004',
    customer_id: RIDER.id,
    pickup_latitude: 23.1352,
    pickup_longitude: -82.3597,
    pickup_address: 'El Capitolio',
    dropoff_latitude: 23.1418,
    dropoff_longitude: -82.3806,
    dropoff_address: '23 y 12, Vedado',
    service_type: 'triciclo_basico',
    payment_method: 'cash',
    days_of_week: daysOfWeek,
    time_of_day: timeOfDay,
    status: 'active',
    next_occurrence_at: nextOccurrenceAt,
    created_at: '2026-11-01T12:00:00Z',
  };
}

let backend: FakeSupabase;
let rides: ReturnType<typeof recurringRide>[];
const originalTz = process.env.TZ;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/feature_flags', (req) => restRowsResponse(req, [{ value: true }]));
  backend.onPath('/rest/v1/recurring_rides', (req) => restRowsResponse(req, rides));
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

afterEach(() => {
  if (originalTz === undefined) delete process.env.TZ;
  else process.env.TZ = originalTz;
});

/** "Próximo viaje: …" as the screen shows it. ICU writes "11:50 p.m." or "11:50 p. m." by version. */
async function nextRideText(): Promise<string> {
  await renderScreen(RecurringRidesScreen);
  await waitFor(() => getByText('El Capitolio'));
  const match = /Próximo viaje: [^A-Z]*?\d\d:\d\d(?: [ap]\. ?m\.)?/.exec(screenText());
  if (!match) throw new Error(`no "Próximo viaje" on screen: «${screenText()}»`);
  return match[0];
}

describe.each(['Asia/Tokyo', 'America/Los_Angeles'])('next recurring ride with the phone in %s', (zone) => {
  beforeEach(() => {
    setDeviceTimeZone(zone);
  });

  it('is Wednesday 9 Dec 23:50 in Cuba, as scheduled', async () => {
    // Cuba is at UTC−4 until November 2027: 03:50 UTC on Thursday 10 Dec is Wednesday 23:50.
    rides = [recurringRide('2026-12-10T03:50:00Z', '23:50', [3])];

    const text = await nextRideText();
    expect(text).toMatch(/^Próximo viaje: mié\.?, 9 dic\.?, (11:50 p\. ?m\.|23:50)$/);
  }, 30000);

  it('is Thursday 10 Dec 00:10 in Cuba, just after midnight', async () => {
    // 04:10 UTC is 00:10 in Cuba, still Wednesday 9 Dec in Los Angeles.
    rides = [recurringRide('2026-12-10T04:10:00Z', '00:10', [4])];

    const text = await nextRideText();
    expect(text).toMatch(/^Próximo viaje: jue\.?, 10 dic\.?, (12:10 a\. ?m\.|00:10)$/);
  }, 30000);
});
