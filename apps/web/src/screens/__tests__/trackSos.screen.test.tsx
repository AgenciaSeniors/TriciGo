// The SOS of a followed ride: what it asks is not taken away by the ride moving on, and a notice that
// did not go out is said (review of TG-18).
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { advance, getButton, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { json } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useParams: () => ({ id: '33333333-3333-4333-8333-333333333333' }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/track/33333333-3333-4333-8333-333333333333',
}));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('next/dynamic', () => ({ default: () => () => null }));

import TrackRidePage from '@/app/track/[id]/page';
import { DRIVER_USER_ID, RIDE_ID, serveRide, type TrackServer } from './trackServer';

vi.setConfig({ testTimeout: 30_000 });
const web = (key: string, vars?: Record<string, unknown>) => tr(key, { ns: 'web', ...vars });
const question = () => document.querySelector('[role="alertdialog"]');
const REPORT = '/rest/v1/incident_reports';
const SMS = '/functions/v1/broadcast-emergency';

let server: TrackServer;
beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

async function openQuestion(ride: Record<string, unknown>) {
  server = await serveRide(ride);
  server.backend.onPath(REPORT, () => json({ id: 'i1' }, { status: 201 }));
  server.backend.onFunction('broadcast-emergency', () => json({ success: true, contacts_notified: 2 }));
  await renderScreen(TrackRidePage);
  await press(await waitFor(() => getButton(web('track.sos_button_aria'))));
  expect(question()).not.toBeNull();
}

describe('SOS of a followed ride', () => {
  it.each([
    ['the driver marks the destination', { status: 'arrived_at_destination' }],
    ['the driver ends the ride', { status: 'completed' }],
    ['the ride loses its driver', { status: 'searching', driver_id: null }],
  ])('%s with the question open: it stays, and sends the SOS of the ride it was asked in', async (_, moved) => {
    await openQuestion({ status: 'in_progress' });
    server.ride = { ...server.ride, ...moved };
    await advance(3_000);
    await waitFor(() => expect(server.backend.requests.filter((r) => r.path.startsWith('/rest/v1/rides')).length).toBeGreaterThan(1));
    await advance(3_000);
    expect(question()).not.toBeNull();
    await press(getButton(web('track.sos_call')));
    await waitFor(() => expect(server.posts(REPORT)).toHaveLength(1));
    expect(server.posts(REPORT)[0]).toMatchObject({ ride_id: RIDE_ID, against_user_id: DRIVER_USER_ID });
    expect(server.posts(SMS)).toHaveLength(1);
  });

  it('sends where the car is when the person confirms, not where it was when the question opened', async () => {
    const at = (latitude: number) => server.backend.onPath('/rest/v1/rpc/get_driver_position_v2', () =>
      json([{ latitude, longitude: -82.37, heading: 0, speed: 9, age_s: 1, recorded_at: new Date(Date.now() + latitude * 1000).toISOString() }]));
    await openQuestion({ status: 'in_progress' });
    at(23.12);
    await advance(1_000);
    at(23.15);
    await advance(1_000);
    await advance(1_000);
    await press(getButton(web('track.sos_call')));
    await waitFor(() => expect(server.posts(SMS)).toHaveLength(1));
    expect(server.posts(SMS)[0]).toMatchObject({ latitude: 23.15, longitude: -82.37 });
  });

  it('is there at the destination too, as in the app', async () => {
    await openQuestion({ status: 'arrived_at_destination' });
  });

  it('is not there once the ride ended', async () => {
    server = await serveRide({ status: 'completed' });
    await renderScreen(TrackRidePage);
    await waitFor(() => expect(screenText()).toContain('Hotel Nacional'));
    expect(queryAllButtons(web('track.sos_button_aria'))).toHaveLength(0);
  });

  it('says that TriciGo did not get it, next to what the contacts got', async () => {
    await openQuestion({ status: 'in_progress' });
    server.backend.onPath(REPORT, () => json({ code: '42501', message: 'refused' }, { status: 403 }));
    await press(getButton(web('track.sos_call')));
    await waitFor(() => {
      expect(screenText()).toContain(web('track.sos_contacts_notified_other', { count: 2 }));
      expect(screenText()).toContain(web('track.sos_report_failed'));
    });
  });
});

it('offers no free cancel for the GPS on a ride that ended', async () => {
  server = await serveRide({ status: 'canceled', driver_gps_status: 'unavailable' });
  await renderScreen(TrackRidePage);
  await waitFor(() => expect(screenText()).toContain('Hotel Nacional'));
  expect(queryAllButtons(web('track.gps_cancel_free'))).toHaveLength(0);
});
