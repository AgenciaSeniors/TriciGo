// The chat follows the driver of the ride: a ride can change driver with the chat open (TG-18).
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { advance, flush, getButton, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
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

// Review of #2065: the ride brought the new driver, but the read that says who that is failed. The page noted
// the driver as read and never asked again: the menu to block and report was gone for good.
describe('the new driver is there and who that is could not be read', () => {
  const MENU = tr('driver_safety.menu_label', { ns: 'web' });
  const whoIs = () => backend.requests.filter((r) => r.path.includes('/rpc/get_assigned_driver_info')).length;
  const failing = () => backend.onPath('/rest/v1/rpc/get_assigned_driver_info', () => json({ message: 'upstream' }, { status: 503 }));
  const answering = () => backend.onPath('/rest/v1/rpc/get_assigned_driver_info', () => json([{ user_id: driver!.user }]));

  /** Beatriz takes the ride of Carlos while the server cannot say who she is. */
  async function changeDriver() {
    await renderScreen(ChatPage);
    await waitFor(() => getButton(MENU));
    failing();
    driver = SECOND;
    const before = whoIs();
    await advance(20_000);
    await waitFor(() => expect(whoIs()).toBeGreaterThan(before));
    await flush();
    // Nothing of the first one is left.
    expect(queryAllButtons(MENU)).toHaveLength(0);
    expect(screenText()).not.toContain('Carlos');
    expect(screenText()).not.toContain('P111111');
  }
  async function expectSecondCanBeBlocked() {
    await waitFor(() => getButton(MENU));
    expect(screenText()).toContain('Beatriz');
    expect(screenText()).toContain('P222222');
    await press(getButton(MENU));
    await press(getButton(tr('block.block_driver')));
    const inDialog = () => [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button, [role="dialog"] button')];
    await waitFor(() => expect(inDialog().length).toBeGreaterThan(0));
    await press(inDialog().at(-1)!);
    await waitFor(() => expect(backend.requests.filter((r) => r.path.includes('/rpc/block_user')).map((r) => (r.body as { p_blocked_id: string }).p_blocked_id)).toEqual([SECOND.user]));
  }

  it('asks again until it knows, and then does not ask any more', async () => {
    await changeDriver();
    const before = whoIs();
    await advance(20_000);
    await waitFor(() => expect(whoIs()).toBe(before + 1));
    answering();
    await advance(20_000);
    await expectSecondCanBeBlocked();
    const known = whoIs();
    await advance(60_000);
    await flush();
    expect(whoIs()).toBe(known);
  });

  it('also when the ride ended meanwhile, which stops the reads of its status', async () => {
    await changeDriver();
    status = 'completed';
    await advance(20_000);
    await flush();
    answering();
    await advance(20_000);
    await expectSecondCanBeBlocked();
    const reads = backend.requests.length;
    await advance(60_000);
    await flush();
    expect(backend.requests.length).toBe(reads);
  });

  // On a slow line each turn dropped the read of the one before, which was about to answer.
  it('waits for a read that takes longer than a turn', async () => {
    await renderScreen(ChatPage);
    await waitFor(() => getButton(MENU));
    let answer: () => void = () => undefined;
    const slow = new Promise<Response>((resolve) => { answer = () => resolve(json([{ user_id: SECOND.user }])); });
    backend.onPath('/rest/v1/rpc/get_assigned_driver_info', async () => (await slow).clone());
    driver = SECOND;
    const before = whoIs();
    await advance(20_000);
    await waitFor(() => expect(whoIs()).toBe(before + 1));
    await advance(40_000);
    await flush();
    expect(whoIs()).toBe(before + 1);
    answer();
    await waitFor(() => getButton(MENU));
    expect(screenText()).toContain('P222222');
  });
});
