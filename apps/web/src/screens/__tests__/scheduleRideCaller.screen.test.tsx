// TG-90 v6 B1: /book books through createRide, which asks GoTrue who is booking before its
// INSERT. A schedule changed while that answer is pending sent the old hour.

import type { ReactNode } from 'react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { isDisabled, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { scheduleToField } from '@tricigo/utils';

const navigation = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
}));
const RIDER = vi.hoisted(() => ({ id: '7a7d1c43-2b0e-4f0b-9d5e-3f6f6f1a2b03', phone: '+5355550199' }));
const RIDE_ID = '5d1f3c2a-8b4e-4a6f-9c0d-1e2f3a4b5c6f';

vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ id: '5d1f3c2a-8b4e-4a6f-9c0d-1e2f3a4b5c6f' }),
  usePathname: () => '/book',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('next/image', () => ({ default: ({ alt }: { alt: string }) => <img alt={alt} /> }));
vi.mock('next/dynamic', () => ({ default: () => () => null })); // the map needs a real browser
vi.mock('@/app/providers', () => ({
  useAuth: () => ({ user: RIDER, isAuthenticated: true, isLoading: false, signOut: async () => undefined }),
}));

import BookPage from '@/app/book/page';
import { getRequestButton } from './requestButton';

vi.setConfig({ testTimeout: 30_000 });
const WAIT_MS = 8000;

const realTz = process.env.TZ;
process.env.TZ = 'Europe/Madrid';
afterAll(() => {
  if (realTz === undefined) delete process.env.TZ;
  else process.env.TZ = realTz;
});

// Every hour costs 1,250 CUP, except from 3 to 4 in the morning: 2,000.
const CONFIG = {
  id: '9b0e7f3a-5c1d-4e2f-8a6b-0c1d2e3f4a5c', slug: 'triciclo_basico', service_type: 'triciclo_basico', name_es: 'Triciclo', is_active: true,
  base_fare_cup: 300, per_km_rate_cup: 120, per_minute_rate_cup: 10, min_fare_cup: 1250, max_passengers: 4,
};
const DAWN = { ...CONFIG, id: '9b0e7f3a-5c1d-4e2f-8a6b-0c1d2e3f4a5d', min_fare_cup: 2000, time_window_start: '03:00:00', time_window_end: '04:00:00', day_of_week: null };

// Three days from now in Cuba, at 3:30 in the morning.
const DAY = scheduleToField(new Date(Date.now() + 3 * 86_400_000)).slice(0, 10);

let backend: FakeSupabase;
const posted = () => backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'));
const field = () => document.querySelector('input[type="datetime-local"]') as HTMLInputElement | null;

beforeEach(async () => {
  navigation.router.push.mockReset();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/feature_flags', (req) =>
    restRowsResponse(req, req.path.includes('key=eq.scheduled_rides_enabled') ? [{ value: true }] : []));
  backend.onPath('/rest/v1/service_type_configs', (req) =>
    restRowsResponse(req, req.path.includes('slug=eq.triciclo_basico') ? [CONFIG] : []));
  backend.onPath('/rest/v1/pricing_rules', (req) => restRowsResponse(req, [DAWN]));
  backend.onPath('/rest/v1/rides', (req) =>
    req.method === 'POST'
      ? json({ ...(req.body as object), id: RIDE_ID, created_at: new Date().toISOString() }, { status: 201 })
      : emptyRestResponse(req));
  await backend.signIn(RIDER);
});
afterEach(() => { sessionStorage.clear(); });

/** Holds GoTrue's /auth/v1/user (requireCallerId in createRide) until release(). */
function holdCallerCheck() {
  let release!: () => void;
  const opened = new Promise<void>((r) => { release = r; });
  let reached = false;
  backend.onPath('/auth/v1/user', async () => {
    reached = true;
    await opened;
    return json({
      id: RIDER.id, aud: 'authenticated', role: 'authenticated', phone: RIDER.phone.replace(/^\+/, ''), email: '',
      app_metadata: { provider: 'phone' }, user_metadata: {}, created_at: new Date(0).toISOString(),
    });
  });
  return { reached: () => reached, release: () => release() };
}

const checkbox = () => waitFor(() => {
  const label = [...document.querySelectorAll('label')].find((l) => l.textContent?.includes('Programar viaje'));
  expect(label).toBeTruthy();
  return label!.querySelector('input')!;
}, WAIT_MS);
const bookButton = () => waitFor(() => {
  const button = getRequestButton();
  expect(isDisabled(button)).toBe(false);
  return button;
}, WAIT_MS);
const CHANGED = 'Cambiaste la hora del viaje. Revisa y confirma de nuevo.';

describe('web /book, the schedule changes while GoTrue is asked (TG-90 v6 B1)', () => {
  beforeEach(async () => {
    sessionStorage.setItem('tricigo_book_draft', JSON.stringify({
    owner: RIDER.id,
      pickup: { label: 'El Capitolio', address: 'Paseo del Prado', latitude: 23.1352, longitude: -82.3597 },
      dropoff: { label: 'Hotel Nacional', address: 'Calle 21 y O', latitude: 23.1426, longitude: -82.381 },
    }));
    await renderScreen(BookPage);
    await waitFor(() => expect(isDisabled(getRequestButton())).toBe(false), WAIT_MS);
    await press(await checkbox());
    await typeInto(field()!, `${DAY}T03:30`);
    await waitFor(() => expect(screenText()).toContain('2,000'), WAIT_MS);
  });

  it('changing the hour sends nothing and asks to confirm again', async () => {
    const button = await bookButton();
    const g = holdCallerCheck();
    await press(button);
    await waitFor(() => expect(g.reached()).toBe(true), WAIT_MS);
    await typeInto(field()!, `${DAY}T10:30`);
    await act(async () => { g.release(); await new Promise((r) => setTimeout(r, 300)); });
    expect(posted()).toHaveLength(0);
    await waitFor(() => expect(screenText()).toContain(CHANGED), WAIT_MS);
  });

  it('turning "Programar" off sends nothing and asks to confirm again', async () => {
    const button = await bookButton();
    const g = holdCallerCheck();
    await press(button);
    await waitFor(() => expect(g.reached()).toBe(true), WAIT_MS);
    await press(await checkbox());
    await act(async () => { g.release(); await new Promise((r) => setTimeout(r, 300)); });
    expect(posted()).toHaveLength(0);
    await waitFor(() => expect(screenText()).toContain(CHANGED), WAIT_MS);
  });

  it('control: with the schedule unchanged the held check still books', async () => {
    const button = await bookButton();
    const g = holdCallerCheck();
    await press(button);
    await waitFor(() => expect(g.reached()).toBe(true), WAIT_MS);
    g.release();
    await waitFor(() => expect(posted()).toHaveLength(1), WAIT_MS);
    expect(scheduleToField(new Date((posted()[0]!.body as { scheduled_at: string }).scheduled_at))).toBe(`${DAY}T03:30`);
  });
});
