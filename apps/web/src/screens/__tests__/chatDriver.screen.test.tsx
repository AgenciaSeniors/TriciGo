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

it('a new driver does not arrive as already blocked', async () => {
  // The plate of the first one never came, so who the driver is is read again every turn.
  backend.onPath('/rest/v1/vehicles', () => json({ message: 'down' }, { status: 503 }));
  await renderScreen(ChatPage);
  await waitFor(() => expect(screenText()).toContain('Carlos'));
  const menu = () => press(getButton(tr('driver_safety.menu_label', { ns: 'web' })));
  await menu();
  await press(getButton(tr('block.block_driver')));
  await waitFor(() => expect(document.querySelector('[role="alertdialog"], [role="dialog"]')).not.toBeNull());
  await press([...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button, [role="dialog"] button')].at(-1)!);
  await waitFor(() => expect(screenText()).toContain(tr('block.blocked_ok')));

  // The ride changes driver between the read of its status and the one of its driver.
  const row = (who: typeof FIRST) => ({ id: RIDE_ID, customer_id: RIDER, driver_id: who.profile, status: 'accepted', service_type: 'triciclo_basico' });
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [row(req.path.includes('select=status') ? FIRST : SECOND)]));
  driver = SECOND;
  await advance(20_000);
  await waitFor(() => expect(screenText()).toContain('Beatriz'));
  expect(screenText()).not.toContain(tr('block.blocked_ok'));
  if (queryAllButtons(tr('block.block_driver')).length === 0) await menu();
  expect(queryAllButtons(tr('block.block_driver'))).toHaveLength(1);
});

// The status of the ride is read again while it can change, and it says whether the chat can be written in.
describe('the status of the ride', () => {
  const field = () => document.querySelector('.chat-page input, .chat-page textarea');
  const polls = () => backend.requests.filter((r) => decodeURIComponent(r.path).includes('select=status,driver_id&')).length;

  // While searching too: the chat opens when a driver accepts (TG-131).
  it.each(['searching', 'accepted', 'in_progress', 'arrived_at_destination'])('is read again while it is %s, without the phone of the driver', async (now) => {
    status = now;
    await renderScreen(ChatPage);
    await waitFor(() => expect(backend.requests.some((r) => r.path.startsWith('/rest/v1/rides'))).toBe(true));
    await flush();
    const contact = () => backend.requests.filter((r) => /get_ride_contact_info|get_assigned_driver_info/.test(r.path)).length;
    const before = contact();
    await advance(20_000);
    await waitFor(() => expect(polls()).toBe(1));
    await advance(20_000);
    await waitFor(() => expect(polls()).toBe(2));
    expect(contact()).toBe(before);
  });

  it('is not read any more once the ride ends', async () => {
    await renderScreen(ChatPage);
    await waitFor(() => expect(screenText()).toContain('P111111'));
    expect(field()).not.toBeNull();
    status = 'completed';
    await advance(20_000);
    await waitFor(() => expect(field()).toBeNull());
    const reads = backend.requests.length;
    await advance(60_000);
    await flush();
    expect(backend.requests.length).toBe(reads);
  });

  // Review of #2065: who the driver is takes several requests, and the first one says the status. When they ended,
  // that old status opened the field of a chat the server had already closed.
  it('does not go back with a late answer about the driver', async () => {
    status = 'in_progress';
    await renderScreen(ChatPage);
    await waitFor(() => expect(screenText()).toContain('P111111'));
    let answer: () => void = () => undefined;
    const slow = new Promise<Response>((resolve) => { answer = () => resolve(json([{ user_id: SECOND.user }])); });
    backend.onPath('/rest/v1/rpc/get_assigned_driver_info', async () => (await slow).clone());
    driver = SECOND;
    const before = backend.requests.filter((r) => r.path.includes('get_assigned_driver_info')).length;
    await advance(20_000);
    await waitFor(() => expect(backend.requests.filter((r) => r.path.includes('get_assigned_driver_info')).length).toBe(before + 1));
    status = 'completed';
    await advance(20_000);
    await waitFor(() => expect(field()).toBeNull());
    answer();
    // Who the driver is does arrive.
    await waitFor(() => expect(screenText()).toContain('P222222'));
    expect(field()).toBeNull();
  });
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
