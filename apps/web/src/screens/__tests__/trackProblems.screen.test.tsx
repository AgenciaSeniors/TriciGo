// ============================================================
// What /track/[id] says when something fails (TG-10, TG-18): the ride that does not load, the
// connection that drops during the ride, an SOS that reached nobody, an answer that was not saved.
//
// Before: no way to try again without reloading the page, "Actualizando en tiempo real" with the
// network down, and alert() boxes that said nothing once closed.
// ============================================================

import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { advance, getButton, getByText, isDisabled, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useParams: () => ({ id: '33333333-3333-4333-8333-333333333333' }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/track/33333333-3333-4333-8333-333333333333',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('next/dynamic', () => ({ default: () => () => null }));

import TrackRidePage from '@/app/track/[id]/page';
import { PICKUP, serveRide, type TrackServer } from './trackServer';

vi.setConfig({ testTimeout: 20_000 });

const web = (key: string, vars?: Record<string, unknown>) => tr(key, { ns: 'web', ...vars });
const NOTIFIED = i18n.t('track.sos_contacts_notified', { ns: 'web', lng: 'es', count: 2 });
const RETRY = () => tr('retry');
const LIVE = web('track.live_updates');
const STALE = i18n.t('track.live_stale', { ns: 'web', lng: 'es' });
const alerts = () => [...document.querySelectorAll('[role="alert"]')].map((el) => el.textContent).join(' | ');

let server: TrackServer;
const ridesDown = () => server.backend.onPath('/rest/v1/rides', () => json({ message: 'no' }, { status: 503 }));
const ridesUp = () => server.backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [server.ride]));
const loaded = () => waitFor(() => expect(screenText()).toContain('Capitolio, Centro Habana'));

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => undefined); }); // jsdom cannot open tel:
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
});

describe('the ride does not load', () => {
  it('says so and "Reintentar" reads it again', async () => {
    server = await serveRide();
    ridesDown();
    await renderScreen(TrackRidePage);
    await waitFor(() => expect(alerts()).toContain(web('track.error_loading')));
    ridesUp();
    await press(getButton(RETRY()));
    await loaded();
    expect(queryAllButtons(RETRY())).toHaveLength(0);
  });

  it('a ride that is not there offers no retry: it would answer the same', async () => {
    server = await serveRide();
    server.backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, []));
    await renderScreen(TrackRidePage);
    await waitFor(() => expect(alerts()).toContain(web('track.not_found')));
    expect(queryAllButtons(RETRY())).toHaveLength(0);
  });
});

it('without network the ride stays, and the page stops saying that it is live', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  server = await serveRide();
  await renderScreen(TrackRidePage);
  await loaded();
  expect(screenText()).toContain(LIVE);

  ridesDown();
  await advance(3_000); // one lost read is not news
  expect(screenText()).toContain(LIVE);
  await advance(3_000);
  await waitFor(() => expect(screenText()).toContain(STALE));
  expect(screenText()).not.toContain(LIVE);
  expect(screenText()).toContain('Capitolio, Centro Habana');

  ridesUp();
  await advance(3_000);
  await waitFor(() => expect(screenText()).toContain(LIVE));
  expect(screenText()).not.toContain(STALE);
});

describe('SOS', () => {
  const BROADCAST = '/functions/v1/broadcast-emergency';
  async function sos(answer: () => Response, driverAt: TrackServer['driverAt'] = null) {
    server = await serveRide({ status: 'in_progress' });
    server.driverAt = driverAt;
    server.backend.onPath('/rest/v1/incident_reports', () => json({ id: 'i1' }, { status: 201 }));
    server.backend.onFunction('broadcast-emergency', answer);
    await renderScreen(TrackRidePage);
    await press(await waitFor(() => getButton(web('track.sos_button_aria'))));
    getByText(web('track.sos_confirm'));
  }

  it('says how many contacts got it, and it stays on screen', async () => {
    await sos(() => json({ success: true, contacts_notified: 2 }), PICKUP);
    await press(getButton(web('track.sos_call')));
    await waitFor(() => expect(screenText()).toContain(NOTIFIED));
    expect(server.posts(BROADCAST)).toMatchObject([PICKUP]);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)); });
    expect(screenText()).toContain(NOTIFIED);
  });

  it.each([
    ['nobody was reached', () => json({ success: true, contacts_notified: 0 })],
    ['the message could not be sent', () => json({ error: 'no' }, { status: 500 })],
  ])('%s: it does not say that they know', async (_what, answer) => {
    await sos(answer);
    await press(getButton(web('track.sos_call')));
    await waitFor(() => expect(alerts()).toContain(web('track.sos_contacts_not_reached')));
  });

  it('closing the question calls nobody', async () => {
    await sos(() => json({ success: true, contacts_notified: 2 }));
    await press(getButton(tr('cancel')));
    expect(server.posts(BROADCAST)).toHaveLength(0);
    expect(server.posts('/rest/v1/incident_reports')).toHaveLength(0);
  });
});

describe('the driver has no GPS', () => {
  const ANSWER = '/rest/v1/rpc/rider_respond_to_gps_unavailable';
  async function open(answer: () => Response | Promise<Response>) {
    server = await serveRide({ status: 'accepted', driver_gps_status: 'unavailable' });
    server.backend.onPath(ANSWER, answer);
    await renderScreen(TrackRidePage);
    return waitFor(() => getButton(web('track.gps_continue')));
  }

  it('an answer that was not saved says so next to the buttons, and can be sent again', async () => {
    let fails = true;
    const goOn = await open(() => {
      if (fails) return json({ message: 'no' }, { status: 500 });
      server.ride = { ...server.ride, driver_gps_status: 'ok' };
      return json({ success: true });
    });
    await press(goOn);
    await waitFor(() => expect(alerts()).toContain(web('track.gps_answer_failed')));
    fails = false;
    await press(getButton(web('track.gps_continue')));
    await waitFor(() => expect(queryAllButtons(web('track.gps_continue'))).toHaveLength(0));
  });

  it('a double tap sends one answer', async () => {
    let answer!: () => void;
    const goOn = await open(() => new Promise<Response>((resolve) => { answer = () => resolve(json({ success: true })); }));
    await act(async () => { goOn.click(); goOn.click(); });
    await waitFor(() => expect(isDisabled(goOn)).toBe(true));
    expect(server.posts(ANSWER)).toHaveLength(1);
    await act(async () => { answer(); });
  });
});

it('the driver asks to end the ride: an answer that was not saved says so in the same card', async () => {
  server = await serveRide({
    status: 'in_progress', payment_method: 'tricicoin',
    pickup_at: new Date().toISOString(), finish_requested_at: new Date().toISOString(),
  });
  server.backend.onPath('/rest/v1/rpc/rider_respond_ride_finish', () => json({ message: 'no' }, { status: 500 }));
  await renderScreen(TrackRidePage);
  await press(await waitFor(() => getButton(web('track.finish_yes'))));
  await waitFor(() => expect(getByText(web('track.finish_error')).closest('.track-card')).toBe(getButton(web('track.finish_yes')).closest('.track-card')));
  expect(isDisabled(getButton(web('track.finish_yes')))).toBe(false);
});

describe('the delivery code', () => {
  async function tapCode(writeText?: (text: string) => Promise<void>) {
    server = await serveRide({ ride_mode: 'cargo', status: 'in_progress' });
    server.backend.onPath('/rest/v1/rpc/get_delivery_details_for_ride', () => json([{ recipient_name: 'Ana Pérez', delivery_otp: '4821' }]));
    Object.defineProperty(navigator, 'clipboard', { value: writeText && { writeText }, configurable: true });
    await renderScreen(TrackRidePage);
    await press(await waitFor(() => getButton(/4821/)));
  }

  it('copied: the button says it', async () => {
    const writeText = vi.fn(async () => undefined);
    await tapCode(writeText);
    expect(writeText).toHaveBeenCalledExactlyOnceWith('4821');
    getButton(new RegExp(web('track.code_copied')));
  });

  it('not copied: it says so instead of staying quiet', async () => {
    await tapCode();
    expect(screenText()).toContain(web('track.code_copy_failed'));
    expect(screenText()).toContain('4821');
  });
});

describe('a question over the page, with the keyboard', () => {
  it('the focus goes in, Escape closes it and the focus returns to the button', async () => {
    server = await serveRide();
    await renderScreen(TrackRidePage);
    const cancel = await waitFor(() => getButton(tr('ride.cancel_ride', { ns: 'rider' })));
    cancel.focus();
    await press(cancel);
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.contains(document.activeElement)).toBe(true);

    await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(cancel);
  });
});
