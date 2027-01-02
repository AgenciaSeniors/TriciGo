// ============================================================
// The web chat's quick replies: the chip is shown in the page's language, but
// the message it sends stays in Spanish, because the Cuban driver reads it.
// The screen-texts branch translated the chips; this test makes sure nobody
// sends the translated chip instead (access review of that branch).
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n/web';
import { getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';

const RIDER_ID = '11111111-1111-4111-8111-111111111114';
const RIDE_ID = '33333333-3333-4333-8333-333333333334';

const sent = vi.hoisted(() => ({ bodies: [] as string[] }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useParams: () => ({ rideId: '33333333-3333-4333-8333-333333333334' }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/chat/33333333-3333-4333-8333-333333333334',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('@/components/DriverSafetyActions', () => ({ DriverSafetyActions: () => null }));
vi.mock('@/hooks/useChat', () => ({
  useChat: () => ({
    messages: [],
    loading: false,
    remoteTyping: false,
    remotePresent: false,
    notifyTyping: () => undefined,
    sendError: null,
    sendMessage: async (body: string) => {
      sent.bodies.push(body);
    },
  }),
}));

import ChatPage from '@/app/chat/[rideId]/page';

let backend: FakeSupabase;
let ride: Record<string, unknown>;

beforeEach(async () => {
  sent.bodies.length = 0;
  // jsdom has no scrollIntoView; the page scrolls to the last message.
  Element.prototype.scrollIntoView ??= () => undefined;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rides', (req) =>
    restRowsResponse(req, [ride]),
  );
  ride = { id: RIDE_ID, customer_id: RIDER_ID, driver_id: null, status: 'accepted', service_type: 'triciclo_basico', requester_rides_along: true };
  await backend.signIn({ id: RIDER_ID, phone: '+5350000004' });
});

describe.each([
  { lng: 'es', chip: 'Voy en camino' },
  { lng: 'en', chip: "I'm on my way" },
  { lng: 'pt', chip: 'Estou a caminho' },
])('a quick reply on the web chat in $lng', ({ lng, chip }) => {
  it('shows the chip in that language and sends the message in Spanish', async () => {
    await i18n.changeLanguage(lng);
    await renderScreen(ChatPage);
    await waitFor(() => expect(screenText()).toContain(chip), 8000);
    await press(getButton(chip));
    await waitFor(() => expect(sent.bodies).toEqual(['Voy en camino']), 5000);
  });
});

describe.each([
  { lng: 'es', coming: 'Ya va en camino', wait: 'Espera un momento, por favor' },
  { lng: 'en', coming: 'They are on their way', wait: 'Please wait a moment' },
  { lng: 'pt', coming: 'Já está a caminho', wait: 'Espere um momento, por favor' },
])('a ride booked for someone else, in $lng', ({ lng, coming, wait }) => {
  it('nothing says that who writes is the one who gets in', async () => {
    ride = { ...ride, requester_rides_along: false, status: 'arrived_at_pickup' };
    await i18n.changeLanguage(lng);
    await renderScreen(ChatPage);
    await waitFor(() => expect(screenText()).toContain(coming), 8000);
    expect(screenText()).not.toMatch(/Voy en camino|Espérame|I'm on my way|wait for me|Estou a caminho|Me espere/);
    await press(getButton(coming));
    await press(getButton(wait));
    await waitFor(() => expect(sent.bodies).toEqual(['Ya va en camino', 'Espera un momento, por favor']), 5000);
  });
});

it('speaks for nobody until it knows who travels', async () => {
  await i18n.changeLanguage('es');
  backend.onPath('/rest/v1/rides', () => json({ message: 'no' }, { status: 503 }));
  await renderScreen(ChatPage);
  await waitFor(() => expect(screenText()).toContain('¡Gracias!'), 8000);
  expect(screenText()).not.toContain('Voy en camino');
  expect(screenText()).not.toContain('Espérame');
});
