// The chat follows the driver of the ride: a ride can change driver with the chat open (TG-18).
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { advance, getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const RIDER = '11111111-1111-4111-8111-111111111114';
const RIDE_ID = '33333333-3333-4333-8333-333333333334';
const FIRST = { profile: '22222222-2222-4222-8222-22222222222a', user: 'aaaaaaaa-1111-4111-8111-111111111111', name: 'Carlos Pérez', plate: 'P111111' };
const SECOND = { profile: '22222222-2222-4222-8222-22222222222b', user: 'bbbbbbbb-1111-4111-8111-111111111111', name: 'Beatriz Soto', plate: 'P222222' };

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useParams: () => ({ rideId: '33333333-3333-4333-8333-333333333334' }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/chat/33333333-3333-4333-8333-333333333334',
}));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('@/hooks/useChat', () => ({
  useChat: () => ({
    messages: [], loading: false, remoteTyping: false, remotePresent: false,
    notifyTyping: () => undefined, sendError: null, sendMessage: async () => undefined,
  }),
}));

import ChatPage from '@/app/chat/[rideId]/page';

let backend: FakeSupabase;
let driver: typeof FIRST | null;
let status: string;
beforeEach(async () => {
  driver = FIRST;
  status = 'accepted';
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rides', (req) =>
    restRowsResponse(req, [{ id: RIDE_ID, customer_id: RIDER, driver_id: driver?.profile ?? null, status, service_type: 'triciclo_basico' }]));
  backend.onPath('/rest/v1/rpc/get_assigned_driver_info', () => json(driver ? [{ user_id: driver.user }] : []));
  backend.onPath('/rest/v1/vehicles', (req) => restRowsResponse(req, driver ? [{ make: 'Suzuki', model: 'GN125', color: 'Negro', plate_number: driver.plate }] : []));
  backend.onPath('/rest/v1/rpc/get_ride_party_profiles', () => json({ driver_name: driver?.name ?? null }));
  backend.onPath('/rest/v1/rpc/block_user', () => json({ success: true }));
  await backend.signIn({ id: RIDER, phone: '+5350000004' });
});
afterEach(() => { vi.useRealTimers(); });

it('names, and blocks, the driver the ride has now', async () => {
  await renderScreen(ChatPage);
  await waitFor(() => expect(screenText()).toContain('P111111'));
  driver = null;
  status = 'searching';
  await advance(20_000);
  await waitFor(() => expect(screenText()).not.toContain('P111111'));
  driver = SECOND;
  status = 'accepted';
  await advance(20_000);
  await waitFor(() => expect(screenText()).toContain('P222222'));
  expect(screenText()).toContain('Beatriz');

  await press(getButton(tr('driver_safety.menu_label', { ns: 'web' })));
  await press(getButton(tr('block.block_driver')));
  await waitFor(() => expect(document.querySelector('[role="alertdialog"], [role="dialog"]')).not.toBeNull());
  const confirm = [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button, [role="dialog"] button')].at(-1)!;
  await press(confirm);
  const blocked = () => backend.requests.filter((r) => r.path.includes('/rpc/block_user')).map((r) => (r.body as { p_blocked_id: string }).p_blocked_id);
  await waitFor(() => expect(blocked()).toEqual([SECOND.user]));
});
