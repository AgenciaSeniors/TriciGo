// ============================================================
// Block or report the driver on the web (TG-18, point 1; Apple 1.2), as in the
// rider app:
// - the chat (apps/client/app/chat/[rideId].tsx) has a safety menu with
//   "Bloquear conductor" and "Reportar conductor";
// - the ride detail (apps/client/app/ride/[id].tsx) can block the driver, and
//   here also report them;
// - /profile/blocked-users lists the people the rider blocked, with an unblock
//   per row (apps/client/app/profile/blocked-users.tsx).
//
// The pages run for real against the fake backend: the request that leaves
// the page is the one the real blockService / incidentService build. Only the
// chat's message hook is replaced (realtime channels need a socket).
// ============================================================

import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, isDisabled, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const RIDER_ID = '7a7d1c43-2b0e-4f0b-9d5e-3f6f6f1a2b01';
const RIDE_ID = '5d1f3c2a-8b4e-4a6f-9c0d-1e2f3a4b5c6d';
const DRIVER_PROFILE_ID = '0b6a1d2e-3f4a-4b5c-8d9e-0f1a2b3c4d5e';
const DRIVER_USER_ID = 'c2d3e4f5-a6b7-4c8d-9e0f-1a2b3c4d5e6f';
const HOUR_MS = 3_600_000;

const navigation = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
  params: {} as Record<string, string>,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useParams: () => navigation.params,
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: ReactNode } & Record<string, unknown>) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));

// The ride detail's route map is Leaflet/Mapbox, which needs a real browser.
vi.mock('next/dynamic', () => ({ default: () => () => null }));

// Messages arrive over realtime channels, which need a socket: the chat test
// is about the header's safety menu, so the conversation is empty.
vi.mock('@/hooks/useChat', () => ({
  useChat: () => ({
    messages: [],
    loading: false,
    remoteTyping: false,
    remotePresent: false,
    sendMessage: vi.fn(),
    notifyTyping: vi.fn(),
    sendError: null,
  }),
}));

import RideDetailPage from '@/app/rides/[id]/page';
import ChatPage from '@/app/chat/[rideId]/page';
import BlockedUsersPage from '@/app/profile/blocked-users/page';

const BLOCK = tr('block.block_driver');
const BLOCKED_DONE = tr('block.blocked_ok');
const REPORT = tr('driver_safety.report', { ns: 'web' });
const REPORTED_DONE = tr('driver_safety.reported', { ns: 'web' });
const MENU = tr('driver_safety.menu_label', { ns: 'web' });
const FAILED = tr('driver_safety.action_failed', { ns: 'web' });

// A ride from two hours ago: get_assigned_driver_info (00180) names the
// driver to the rider only for rides created in the last 24 hours.
function rideRow(status: string, overrides: Record<string, unknown> = {}) {
  const createdAt = Date.now() - 2 * HOUR_MS;
  return {
    id: RIDE_ID,
    customer_id: RIDER_ID,
    driver_id: DRIVER_PROFILE_ID,
    vehicle_id: null,
    status,
    service_type: 'triciclo_basico',
    payment_method: 'cash',
    ride_mode: 'passenger',
    is_split: false,
    pickup_address: 'El Capitolio, La Habana',
    dropoff_address: 'Hotel Nacional, La Habana',
    pickup_lat: 23.1352,
    pickup_lng: -82.3597,
    dropoff_lat: 23.1427,
    dropoff_lng: -82.3815,
    estimated_fare_cup: 2500,
    final_fare_cup: status === 'completed' ? 2500 : null,
    estimated_distance_m: 3200,
    estimated_duration_s: 720,
    created_at: new Date(createdAt).toISOString(),
    completed_at: status === 'completed' ? new Date(createdAt + 20 * 60_000).toISOString() : null,
    canceled_at: status === 'canceled' ? new Date(createdAt + 5 * 60_000).toISOString() : null,
    ...overrides,
  };
}

let backend: FakeSupabase;
let confirmSpy: ReturnType<typeof vi.spyOn>;
let blockAnswer: (req: FakeRequest) => Response;
let reportAnswer: (req: FakeRequest) => Response;

function posts(path: string) {
  return backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith(path));
}

function serveRide(row: Record<string, unknown>) {
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [row]));
}

beforeEach(async () => {
  // jsdom has no layout: the chat scrolls to its last message on mount.
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
  navigation.params = { id: RIDE_ID, rideId: RIDE_ID };
  backend = installFakeSupabase();
  await backend.signIn({ id: RIDER_ID, phone: '+5355550199' });
  // Everything a page reads and this test does not care about: no rows.
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/get_assigned_driver_info', () =>
    json([{ user_id: DRIVER_USER_ID, rating_avg: 4.8, total_rides_completed: 120 }]));
  backend.onPath('/rest/v1/rpc/get_ride_party_profiles', () =>
    json({ driver_name: 'Carlos Pérez', driver_avatar_url: null, driver_rating: 4.8 }));
  blockAnswer = () => new Response(null, { status: 204 });
  reportAnswer = (req) => restRowsResponse(req, [{ id: 'inc-1', ...(req.body as object) }]);
  backend.onPath('/rest/v1/rpc/block_user', (req) => blockAnswer(req));
  backend.onPath('/rest/v1/incident_reports', (req) => reportAnswer(req));
  confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
});

afterEach(() => {
  confirmSpy.mockRestore();
});

// Block and report ask in the page's own dialog, not window.confirm() (TG-135).
// The dialog's buttons are Cancel, then the action.
function askDialog(): HTMLElement {
  const el = document.querySelector<HTMLElement>('[role="alertdialog"]');
  if (!el) throw new Error('no dialog');
  return el;
}
async function answer(yes: boolean) {
  const buttons = (await waitFor(askDialog)).querySelectorAll<HTMLElement>('button');
  await press(buttons[yes ? 1 : 0]!);
}

async function openRideDetail() {
  await renderScreen(RideDetailPage);
  return waitFor(() => getButton(BLOCK));
}

describe('web ride detail: block or report the driver', () => {
  it('blocks the driver by users.id after asking, and says so', async () => {
    serveRide(rideRow('completed'));
    const block = await openRideDetail();
    await press(block);

    const asked = await waitFor(askDialog);
    expect(asked.textContent).toContain(tr('block.confirm_title'));
    expect(asked.textContent).toContain(tr('block.confirm_msg'));
    expect(confirmSpy).not.toHaveBeenCalled();
    await answer(true);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    await waitFor(() => {
      if (posts('/rest/v1/rpc/block_user').length !== 1) throw new Error('no block yet');
    });
    // The driver's users.id from get_assigned_driver_info, never the
    // driver_profiles.id stored on the ride.
    expect(posts('/rest/v1/rpc/block_user')[0]!.body).toEqual({ p_blocked_id: DRIVER_USER_ID, p_reason: null });
    await waitFor(() => {
      if (!screenText().includes(tr('driver_safety.blocked_ok', { ns: 'web' }))) throw new Error('no confirmation yet');
    });
    const done = getButton(BLOCKED_DONE);
    expect(isDisabled(done)).toBe(true);
    // A second tap does not ask again or send a second block.
    await press(done);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(posts('/rest/v1/rpc/block_user')).toHaveLength(1);
  });

  it('does nothing when the rider says no', async () => {
    serveRide(rideRow('completed'));
    const block = await openRideDetail();
    await press(block);
    await answer(false);
    await press(getButton(REPORT));
    await answer(false);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(posts('/rest/v1/rpc/block_user')).toHaveLength(0);
    expect(posts('/rest/v1/incident_reports')).toHaveLength(0);
  });

  it('reports the driver with the reason the safety team reads', async () => {
    serveRide(rideRow('completed'));
    await openRideDetail();
    await press(getButton(REPORT));

    const asked = await waitFor(askDialog);
    expect(asked.textContent).toContain(tr('driver_safety.report_confirm_title', { ns: 'web' }));
    expect(asked.textContent).toContain(tr('driver_safety.report_confirm_msg', { ns: 'web' }));
    await answer(true);
    await waitFor(() => {
      if (posts('/rest/v1/incident_reports').length !== 1) throw new Error('no report yet');
    });
    expect(posts('/rest/v1/incident_reports')[0]!.body).toEqual({
      ride_id: RIDE_ID,
      reported_by: RIDER_ID,
      against_user_id: DRIVER_USER_ID,
      type: 'driver_behavior',
      severity: 'medium',
      description: 'Reportado por el pasajero desde el detalle del viaje.',
      status: 'open',
    });
    await waitFor(() => {
      if (!screenText().includes(tr('driver_safety.reported_ok', { ns: 'web' }))) throw new Error('no confirmation yet');
    });
    expect(isDisabled(getButton(REPORTED_DONE))).toBe(true);
  });

  it('says it failed when the server refuses, and lets the rider try again', async () => {
    serveRide(rideRow('completed'));
    blockAnswer = () => json({ code: 'P0001', message: 'Cannot block this user' }, { status: 400 });
    const block = await openRideDetail();
    await press(block);
    await answer(true);
    const alert = await waitFor(() => {
      const el = document.querySelector('[role="alert"]');
      if (!el) throw new Error('no alert yet');
      return el;
    });
    expect(alert.textContent).toBe(FAILED);
    // Never the server's raw text.
    expect(screenText()).not.toContain('Cannot block this user');
    expect(isDisabled(getButton(BLOCK))).toBe(false);
  });

  it('also offers it on a disputed ride', async () => {
    serveRide(rideRow('disputed'));
    await openRideDetail();
    expect(screenText()).toContain(REPORT);
  });

  it('also offers it on a canceled ride that names its driver', async () => {
    serveRide(rideRow('canceled'));
    await openRideDetail();
    expect(screenText()).toContain(REPORT);
  });

  // Known limit, shared with the app's ride detail: after 24 hours
  // get_assigned_driver_info no longer names the driver to the rider, so the
  // page has no users.id to block or report. Changing it needs a server RPC.
  it('offers nothing once the server no longer names the driver (rides older than 24 hours)', async () => {
    serveRide(rideRow('completed', { created_at: new Date(Date.now() - 3 * 24 * HOUR_MS).toISOString() }));
    backend.onPath('/rest/v1/rpc/get_assigned_driver_info', () => json([]));
    await renderScreen(RideDetailPage);
    await waitFor(() => {
      if (!screenText().includes('Completado')) throw new Error('ride not shown yet');
    });
    expect(queryAllButtons(BLOCK)).toHaveLength(0);
    expect(queryAllButtons(REPORT)).toHaveLength(0);
  });

  it('offers nothing while the ride has no driver', async () => {
    serveRide(rideRow('canceled', { driver_id: null }));
    await renderScreen(RideDetailPage);
    await waitFor(() => {
      if (!screenText().includes('Cancelado')) throw new Error('ride not shown yet');
    });
    expect(queryAllButtons(BLOCK)).toHaveLength(0);
    expect(queryAllButtons(REPORT)).toHaveLength(0);
  });
});

describe('web chat: the safety menu', () => {
  async function openMenu() {
    serveRide(rideRow('in_progress'));
    await renderScreen(ChatPage);
    const toggle = await waitFor(() => getButton(MENU));
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await press(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    return toggle;
  }

  it('blocks the driver of this ride', async () => {
    await openMenu();
    await press(getButton(BLOCK));
    await answer(true);
    await waitFor(() => {
      if (posts('/rest/v1/rpc/block_user').length !== 1) throw new Error('no block yet');
    });
    expect(posts('/rest/v1/rpc/block_user')[0]!.body).toEqual({ p_blocked_id: DRIVER_USER_ID, p_reason: null });
    await waitFor(() => {
      if (!screenText().includes(tr('driver_safety.blocked_ok', { ns: 'web' }))) throw new Error('no confirmation yet');
    });
  });

  it('reports the driver as the app does from the chat', async () => {
    await openMenu();
    await press(getButton(REPORT));
    await answer(true);
    await waitFor(() => {
      if (posts('/rest/v1/incident_reports').length !== 1) throw new Error('no report yet');
    });
    expect(posts('/rest/v1/incident_reports')[0]!.body).toMatchObject({
      ride_id: RIDE_ID,
      reported_by: RIDER_ID,
      against_user_id: DRIVER_USER_ID,
      type: 'driver_behavior',
      description: 'Reportado por el pasajero desde el chat del viaje.',
    });
  });

  it('says it failed when the report does not go through', async () => {
    reportAnswer = () => json({ message: 'boom' }, { status: 500 });
    await openMenu();
    await press(getButton(REPORT));
    await answer(true);
    await waitFor(() => {
      if (!screenText().includes(FAILED)) throw new Error('no error yet');
    });
    expect(isDisabled(getButton(REPORT))).toBe(false);
  });

  it('closes the menu with Escape and gives the focus back to its button', async () => {
    const toggle = await openMenu();
    getButton(BLOCK).focus();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await waitFor(() => {
      if (toggle.getAttribute('aria-expanded') !== 'false') throw new Error('still open');
    });
    expect(queryAllButtons(BLOCK)).toHaveLength(0);
    expect(document.activeElement).toBe(toggle);
  });

  it('Escape with the question open closes only the question', async () => {
    const toggle = await openMenu();
    await press(getButton(BLOCK));
    await waitFor(askDialog);
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(posts('/rest/v1/rpc/block_user')).toHaveLength(0);
  });

  // The web chat also opens for a driver (from a notification): the menu is
  // the rider's, and the server would refuse both actions anyway.
  it('has no menu for someone who is not the ride\'s rider', async () => {
    serveRide(rideRow('in_progress', { customer_id: 'd4e5f6a7-b8c9-4d0e-8f1a-2b3c4d5e6f70' }));
    await renderScreen(ChatPage);
    await waitFor(() => {
      if (!backend.requests.some((r) => r.path.startsWith('/rest/v1/rpc/get_assigned_driver_info'))) throw new Error('driver not read yet');
    });
    await waitFor(() => {
      if (!screenText().includes('Carlos')) throw new Error('header not filled yet');
    });
    expect(queryAllButtons(MENU)).toHaveLength(0);
  });

  it('has no menu while the ride has no driver', async () => {
    serveRide(rideRow('searching', { driver_id: null }));
    await renderScreen(ChatPage);
    await waitFor(() => {
      if (!backend.requests.some((r) => r.path.startsWith('/rest/v1/rides'))) throw new Error('ride not read yet');
    });
    expect(queryAllButtons(MENU)).toHaveLength(0);
  });
});

describe('web blocked users page', () => {
  const ANA = { blocked_id: '11111111-2222-4333-8444-555555555555', full_name: 'Ana López', avatar_url: null, reason: null, created_at: '2026-11-30T10:00:00Z' };
  const LUIS = { blocked_id: '66666666-7777-4888-9999-000000000000', full_name: 'Luis Gómez', avatar_url: null, reason: null, created_at: '2026-11-29T10:00:00Z' };
  const UNBLOCK = tr('block.unblock');

  /** The page's own dialog (TG-135): Cancel, then the action. Never the browser's confirm(). */
  async function answerUnblock(yes: boolean) {
    const buttons = document.querySelectorAll<HTMLElement>('[role="alertdialog"] button');
    expect(buttons).toHaveLength(2);
    await press(buttons[yes ? 1 : 0]!);
    expect(confirmSpy).not.toHaveBeenCalled();
  }

  it.each([0, 1])('R2: a stale successful read followed by the current failure offers retry (stale read %s)', async (staleIndex) => {
    const finish: Array<(response: Response) => void> = [];
    backend.onPath('/rest/v1/rpc/get_blocked_users', () => new Promise<Response>((resolve) => { finish.push(resolve); }));
    await renderScreen(BlockedUsersPage);
    await waitFor(() => expect(finish).toHaveLength(1));
    // Cover a stale initial load and a stale focus refresh.
    for (let i = 0; i <= staleIndex; i++) {
      await act(async () => { window.dispatchEvent(new Event('focus')); });
      await waitFor(() => expect(finish).toHaveLength(i + 2));
    }
    await act(async () => {
      for (let i = 0; i <= staleIndex; i++) finish[i]!(json([ANA]));
    });
    await flush();
    await act(async () => { finish[staleIndex + 1]!(json({ message: 'Read unavailable' }, { status: 503 })); });
    await flush();
    expect(screenText()).toContain(tr('blocked_users.load_error', { ns: 'web' }));
    expect(getButton(tr('blocked_users.retry', { ns: 'web' }))).toBeTruthy();
    expect(screenText()).not.toContain(ANA.full_name);
    backend.onPath('/rest/v1/rpc/get_blocked_users', () => json([ANA]));
    await press(getButton(tr('blocked_users.retry', { ns: 'web' })));
    await waitFor(() => expect(screenText()).toContain(ANA.full_name));
  });

  it('lists the blocked people and unblocks one after asking', async () => {
    backend.onPath('/rest/v1/rpc/get_blocked_users', () => json([ANA, LUIS]));
    backend.onPath('/rest/v1/rpc/unblock_user', () => new Response(null, { status: 204 }));
    await renderScreen(BlockedUsersPage);
    await waitFor(() => {
      if (!screenText().includes('Luis Gómez')) throw new Error('list not shown yet');
    });
    expect(screenText()).toContain('Ana López');

    await press(getButton(`${UNBLOCK}: Ana López`));
    const asked = document.querySelector('[role="alertdialog"]')!.textContent;
    expect(asked).toContain(tr('block.unblock_title'));
    expect(asked).toContain(tr('block.unblock_confirm', { name: 'Ana López' }));
    await answerUnblock(true);
    await waitFor(() => {
      if (screenText().includes('Ana López')) throw new Error('still listed');
    });
    expect(posts('/rest/v1/rpc/unblock_user')[0]!.body).toEqual({ p_blocked_id: ANA.blocked_id });
    expect(screenText()).toContain('Luis Gómez');
    expect(screenText()).toContain(tr('block.unblocked_ok'));
  });

  it('keeps the row and says so when the unblock fails', async () => {
    backend.onPath('/rest/v1/rpc/get_blocked_users', () => json([ANA]));
    backend.onPath('/rest/v1/rpc/unblock_user', () => json({ message: 'boom' }, { status: 500 }));
    await renderScreen(BlockedUsersPage);
    const unblock = await waitFor(() => getButton(`${UNBLOCK}: Ana López`));
    await press(unblock);
    await answerUnblock(true);
    await waitFor(() => {
      if (!screenText().includes(tr('blocked_users.unblock_failed', { ns: 'web' }))) throw new Error('no error yet');
    });
    expect(screenText()).toContain('Ana López');
  });

  it('does not unblock when the rider says no', async () => {
    backend.onPath('/rest/v1/rpc/get_blocked_users', () => json([ANA]));
    await renderScreen(BlockedUsersPage);
    await press(await waitFor(() => getButton(`${UNBLOCK}: Ana López`)));
    await answerUnblock(false);
    expect(posts('/rest/v1/rpc/unblock_user')).toHaveLength(0);
    expect(screenText()).toContain('Ana López');
  });

  it('says nobody is blocked when the list is empty', async () => {
    backend.onPath('/rest/v1/rpc/get_blocked_users', () => json([]));
    await renderScreen(BlockedUsersPage);
    await waitFor(() => {
      if (!screenText().includes(tr('block.no_blocked'))) throw new Error('no empty state yet');
    });
  });

  it('shows an error with a retry when the list cannot load, not an empty list', async () => {
    let calls = 0;
    backend.onPath('/rest/v1/rpc/get_blocked_users', () => {
      calls += 1;
      return calls === 1 ? json({ message: 'canceling statement due to statement timeout', code: '57014' }, { status: 500 }) : json([ANA]);
    });
    await renderScreen(BlockedUsersPage);
    await waitFor(() => {
      if (!screenText().includes(tr('blocked_users.load_error', { ns: 'web' }))) throw new Error('no error yet');
    });
    expect(screenText()).not.toContain(tr('block.no_blocked'));
    await press(getButton(tr('blocked_users.retry', { ns: 'web' })));
    await waitFor(() => {
      if (!screenText().includes('Ana López')) throw new Error('list not shown after retry');
    });
  });

  // TG-18 (reserve P2 of #1392): someone blocked in another tab or on the phone
  // showed "No bloqueaste a nadie" until a reload.
  const comeBack = (event: 'focus' | 'visibilitychange') =>
    act(async () => {
      if (event === 'focus') window.dispatchEvent(new Event('focus'));
      else document.dispatchEvent(new Event('visibilitychange'));
    });

  describe('blocked list recovery on tab return', () => {
    const path = '/rest/v1/rpc/get_blocked_users';
    const failure = () => json({ message: 'Read unavailable' }, { status: 503 });
    const retry = tr('blocked_users.retry', { ns: 'web' });
    const error = tr('blocked_users.load_error', { ns: 'web' });

    it('ignores hidden tab events and recovers from an initial error when visible', async () => {
      backend.onPath(path, failure);
      await renderScreen(BlockedUsersPage);
      await waitFor(() => getButton(retry));
      backend.onPath(path, () => json([LUIS]));

      const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
      try {
        await comeBack('visibilitychange');
        await comeBack('focus');
        await flush();
        expect(posts(path)).toHaveLength(1);
        expect(screenText()).toContain(error);

        visibility.mockReturnValue('visible');
        await comeBack('visibilitychange');
        await flush();
        expect(posts(path)).toHaveLength(2);
        expect(getButton(`${UNBLOCK}: ${LUIS.full_name}`)).toBeTruthy();
        expect(screenText()).not.toContain(error);
        expect(queryAllButtons(retry)).toHaveLength(0);
      } finally {
        visibility.mockRestore();
      }
    });

    it.each(['obsolete list', 'error'])('ignores a late retry returning an %s after focus recovered', async (reply) => {
      backend.onPath(path, failure);
      await renderScreen(BlockedUsersPage);
      await waitFor(() => getButton(retry));

      let finish!: (response: Response) => void;
      backend.onPath(path, () => new Promise<Response>((resolve) => { finish = resolve; }));
      await press(getButton(retry));
      await waitFor(() => expect(finish).toBeDefined());
      backend.onPath(path, () => json([LUIS]));
      await comeBack('focus');
      await flush();
      expect(getButton(`${UNBLOCK}: ${LUIS.full_name}`)).toBeTruthy();

      await act(async () => { finish(reply === 'error' ? failure() : json([ANA])); });
      await flush();
      expect(getButton(`${UNBLOCK}: ${LUIS.full_name}`)).toBeTruthy();
      expect(screenText()).not.toContain(ANA.full_name);
      expect(screenText()).not.toContain(error);
      expect(queryAllButtons(retry)).toHaveLength(0);
    });

    it('keeps the current empty list when an older visibility read arrives after focus', async () => {
      backend.onPath(path, () => json([ANA]));
      await renderScreen(BlockedUsersPage);
      await waitFor(() => getButton(`${UNBLOCK}: ${ANA.full_name}`));

      let finish!: (response: Response) => void;
      backend.onPath(path, () => new Promise<Response>((resolve) => { finish = resolve; }));
      await comeBack('visibilitychange');
      await flush();
      expect(finish).toBeDefined();
      expect(screenText()).toContain(ANA.full_name);
      backend.onPath(path, () => json([]));
      await comeBack('focus');
      await flush();
      expect(screenText()).toContain(tr('block.no_blocked'));

      await act(async () => { finish(json([ANA])); });
      await flush();
      expect(screenText()).toContain(tr('block.no_blocked'));
      expect(screenText()).not.toContain(ANA.full_name);
      expect(posts('/rest/v1/rpc/unblock_user')).toHaveLength(0);
    });
  });

  it.each(['focus', 'visibilitychange'] as const)('reads the list again on %s', async (event) => {
    let list: unknown[] = [];
    backend.onPath('/rest/v1/rpc/get_blocked_users', () => json(list));
    await renderScreen(BlockedUsersPage);
    await waitFor(() => {
      if (!screenText().includes(tr('block.no_blocked'))) throw new Error('no empty state yet');
    });
    list = [ANA];
    await comeBack(event);
    await waitFor(() => {
      if (!screenText().includes('Ana López')) throw new Error('not read again');
    });
    expect(screenText()).not.toContain(tr('block.no_blocked'));
  });

  it('a failed read on coming back keeps the list, with no error', async () => {
    let fail = false;
    backend.onPath('/rest/v1/rpc/get_blocked_users', () => (fail ? json({ message: 'boom' }, { status: 500 }) : json([ANA])));
    await renderScreen(BlockedUsersPage);
    await waitFor(() => getButton(`${UNBLOCK}: Ana López`));
    fail = true;
    const before = posts('/rest/v1/rpc/get_blocked_users').length;
    await comeBack('focus');
    await waitFor(() => {
      if (posts('/rest/v1/rpc/get_blocked_users').length === before) throw new Error('not read again');
    });
    expect(screenText()).toContain('Ana López');
    expect(screenText()).not.toContain(tr('blocked_users.load_error', { ns: 'web' }));
  });

  it('a read that answers after an unblock does not bring the person back, and the focus stays on the title', async () => {
    let answer: ((r: Response) => void) | null = null;
    let calls = 0;
    backend.onPath('/rest/v1/rpc/get_blocked_users', () => {
      calls += 1;
      return calls === 1 ? json([ANA, LUIS]) : new Promise<Response>((resolve) => { answer = resolve; });
    });
    backend.onPath('/rest/v1/rpc/unblock_user', () => new Response(null, { status: 204 }));
    await renderScreen(BlockedUsersPage);
    await waitFor(() => getButton(`${UNBLOCK}: Ana López`));
    // Not awaited inside act: the read stays unanswered until the test says so.
    window.dispatchEvent(new Event('focus'));
    await waitFor(() => {
      if (!answer) throw new Error('second read not sent yet');
    });
    await press(getButton(`${UNBLOCK}: Ana López`));
    await answerUnblock(true);
    await waitFor(() => {
      if (screenText().includes('Ana López')) throw new Error('still listed');
    });
    expect(document.activeElement?.tagName).toBe('H1');
    await act(async () => { answer!(json([ANA, LUIS])); });
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(screenText()).not.toContain('Ana López');
    expect(document.activeElement?.tagName).toBe('H1');
  });
});
