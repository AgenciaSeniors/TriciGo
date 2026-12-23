// ============================================================
// The shared link /track/share/<token> (TG-10, TG-18), for whoever opens it: the passenger that
// somebody else booked for, their family, or who receives a package.
//
// - A link that stopped being shared kept the route and the driver on an open page, "en tiempo real".
// - Without network it had no way to try again, and said that it was live.
// - "Copiar enlace" opened the share sheet, and a second tap opened it again.
// - It said "Sigue mi viaje", "Tu conductor" and "Tu envío" to people that are none of that.
// ============================================================

import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { advance, getButton, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const TOKEN = 'cd'.repeat(12);
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useParams: () => ({ token: 'cd'.repeat(12) }),
  usePathname: () => '/track/share/x',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('next/dynamic', () => ({ default: () => () => <div data-testid="map" /> }));

import SharedTrackingPage from '@/app/track/share/[token]/page';

vi.setConfig({ testTimeout: 20_000 });

const web = (key: string, vars?: Record<string, unknown>) => tr(key, { ns: 'web', ...vars });
const url = `https://tricigo.com/track/share/${TOKEN}`;
const FULL = '/rest/v1/rpc/get_shared_ride_by_token';
const STATE = '/rest/v1/rpc/get_shared_trip_state';
const DELIVERY = '/rest/v1/rpc/get_public_delivery_by_token';

let backend: FakeSupabase;
const map = () => document.querySelector('[data-testid="map"]');

function share(status: string) {
  backend.onPath(FULL, () => json([{
    id: '44444444-4444-4444-8444-444444444444', status, service_type: 'moto_standard',
    pickup_lat: 23.1352, pickup_lng: -82.3597, dropoff_lat: 23.1437, dropoff_lng: -82.3816,
    pickup_address: 'Capitolio', dropoff_address: 'Hotel Nacional', estimated_duration_s: 1380,
    driver_first_name: 'Carlos', vehicle_make: 'Suzuki', vehicle_plate: 'P987654',
  }]));
  backend.onPath(STATE, () => json([{ status, driver_lat: 23.14, driver_lng: -82.37 }]));
}
function shareDelivery(status: string) {
  share(status);
  backend.onPath(DELIVERY, () => json([{ status, recipient_first_name: 'Ana', package_description: 'Medicinas', package_category: 'documentos' }]));
}

const loaded = () => waitFor(() => expect(screenText()).toContain('Capitolio'));

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json([]));
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await act(async () => { await i18n.changeLanguage('es'); });
});

describe('what the page can still show', () => {
  it('a link that is no longer shared leaves the screen of whoever had it open', async () => {
    share('in_progress');
    await renderScreen(SharedTrackingPage);
    await loaded();
    // The rider touched "Dejar de compartir".
    backend.onPath(FULL, () => json([]));
    backend.onPath(STATE, () => json([]));
    await advance(3_000);
    await waitFor(() => expect(screenText()).toContain(web('track.invalid_link')));
    expect(map()).toBeNull();
    expect(screenText()).not.toMatch(/Capitolio|Carlos|P987654/);
    expect(queryAllButtons(tr('retry'))).toHaveLength(0);
  });

  it('it does not load: "Reintentar" reads it again', async () => {
    backend.onPath(FULL, () => json({ message: 'no' }, { status: 503 }));
    await renderScreen(SharedTrackingPage);
    await waitFor(() => expect(screenText()).toContain(web('track.error_loading')));
    share('in_progress');
    await press(getButton(tr('retry')));
    await loaded();
  });

  it('without network it keeps the last thing, and says that it is old', async () => {
    share('in_progress');
    await renderScreen(SharedTrackingPage);
    await loaded();
    expect(screenText()).toContain(web('track.live_updates'));
    backend.onPath(STATE, () => json({ message: 'no' }, { status: 503 }));
    backend.onPath(FULL, () => json({ message: 'no' }, { status: 503 }));
    await advance(3_000);
    await advance(3_000);
    await waitFor(() => expect(screenText()).toContain(web('track.live_stale')));
    expect(screenText()).not.toContain(web('track.live_updates'));
    // A full read that fails (here, for a change of language) does not take the ride away either.
    await act(async () => { await i18n.changeLanguage('en'); });
    await advance(100);
    expect(map()).not.toBeNull();

    share('in_progress');
    await advance(3_000);
    await waitFor(() => expect(screenText()).toContain(i18n.t('track.live_updates', { ns: 'web', lng: 'en' })));
  });
});

describe('who is reading', () => {
  const MINE: Record<string, RegExp> = {
    es: /recogerte|\btu (conductor|envío|destino)|mi viaje|llegaste/i,
    en: /pick you up|\byour (driver|delivery|destination)|my (trip|ride)|you arrived/i,
    pt: /buscar você|te buscar|seu motorista|sua entrega|seu destino|minha viagem|você chegou/i,
  };
  const link = () => document.querySelector<HTMLAnchorElement>('a[href^="https://wa.me/"]')!;

  describe.each(['es', 'en', 'pt'])('in %s', (lng) => {
    it.each(['searching', 'accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination'])(
      '%s says nothing that only the rider could read',
      async (status) => {
        await act(async () => { await i18n.changeLanguage(lng); });
        for (const kind of [share, shareDelivery]) {
          kind(status);
          const screen = await renderScreen(SharedTrackingPage);
          await loaded();
          const read = `${screenText()} ${decodeURIComponent(link().href)}`;
          expect(read.match(MINE[lng]!)).toBeNull();
          await screen.unmount();
        }
      },
    );
  });

  it('the WhatsApp message says what is being followed', async () => {
    share('in_progress');
    const ride = await renderScreen(SharedTrackingPage);
    await loaded();
    expect(decodeURIComponent(link().href)).toContain(web('track.share_message_ride', { url }));
    await ride.unmount();

    shareDelivery('in_progress');
    await renderScreen(SharedTrackingPage);
    await loaded();
    expect(decodeURIComponent(link().href)).toContain(web('track.share_message_delivery', { url }));
    expect(document.querySelector('h1')?.textContent).toBe(web('track.title_delivery'));
  });
});

describe('"Copiar enlace"', () => {
  it('copies the link once for a double tap, and never opens the share sheet', async () => {
    const sheet = vi.fn(async () => undefined);
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { userAgent: 'test', share: sheet, clipboard: { writeText } });
    share('in_progress');
    await renderScreen(SharedTrackingPage);
    await loaded();
    const button = getButton(web('track.share_link'));
    await act(async () => { button.click(); });
    await act(async () => { button.click(); });
    expect(writeText).toHaveBeenCalledExactlyOnceWith(url);
    expect(sheet).not.toHaveBeenCalled();
    getButton(web('track.copied'));
  });

  it('when the browser refuses, the link stays on screen to copy by hand', async () => {
    vi.stubGlobal('navigator', { userAgent: 'test', clipboard: undefined });
    share('in_progress');
    await renderScreen(SharedTrackingPage);
    await loaded();
    await press(getButton(web('track.share_link')));
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(url);
  });
});
