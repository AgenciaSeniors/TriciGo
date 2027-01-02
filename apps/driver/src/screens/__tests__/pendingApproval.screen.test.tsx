// TG-12, case 1. Exercise the screen that owns navigation out of onboarding.
// The router spy records the replacement but does not unmount the screen.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { router } from 'expo-router';
import { advance, flush, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import { installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import type { DriverProfile, User } from '@tricigo/types';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import { useOnboardingStore } from '@/stores/onboarding.store';
import PendingScreen from '../../../app/onboarding/pending';

const user = { id: '11111111-1111-4111-8111-111111111111', role: 'driver' } as User;
const waiting = {
  id: '22222222-2222-4222-8222-222222222222', user_id: user.id, status: 'under_review',
} as DriverProfile;
const approved = { ...waiting, status: 'approved' } as const;
const profiles = '/rest/v1/driver_profiles';
let backend: FakeSupabase;
const listeners = new Set<(state: AppStateStatus) => void>();

beforeEach(async () => {
  vi.useFakeTimers();
  vi.spyOn(AppState, 'addEventListener').mockImplementation((event, fn) => {
    if (event === 'change') listeners.add(fn);
    return { remove: () => { listeners.delete(fn); } };
  });
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', () => json([]));
  backend.onPath(profiles, (req) => restRowsResponse(req, [waiting]));
  await backend.signIn(user);
  useAuthStore.getState().setUser(user);
  useDriverStore.getState().setProfile(waiting);
  useOnboardingStore.getState().reset();
});

afterEach(() => {
  listeners.clear();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function returnAfterApproval(via: 'focus' | 'foreground') {
  await renderScreen(PendingScreen);
  await flush();
  expect(screenText()).toContain(tr('onboarding.pending_review', { ns: 'driver' }));
  expect(router.replace).not.toHaveBeenCalled();
  if (via === 'foreground') {
    await act(async () => {
      for (const listener of listeners) listener('background');
    });
  }
  backend.onPath(profiles, (req) => restRowsResponse(req, [approved]));
  await act(async () => {
    if (via === 'focus') refocusScreens();
    else for (const listener of listeners) listener('active');
  });
  await flush();
}

function expectApproved() {
  expect(useDriverStore.getState().profile).toMatchObject(approved);
  expect(vi.mocked(router.replace).mock.calls).toEqual([['/(tabs)']]);
}

describe('pending approval (TG-12)', () => {
  it.each(['focus', 'foreground'] as const)('enters the tabs by the next poll after %s', async (via) => {
    await returnAfterApproval(via);
    await advance(15_000);
    expectApproved();
  });

  it('keeps the application on a transient error and recovers on the next poll', async () => {
    backend.onPath(profiles, () => json({ message: 'timeout' }, { status: 408 }));
    await renderScreen(PendingScreen);
    await flush();
    expect(router.replace).not.toHaveBeenCalled();
    expect(screenText()).toContain(tr('onboarding.pending_review', { ns: 'driver' }));

    backend.onPath(profiles, (req) => restRowsResponse(req, [approved]));
    await advance(15_000);
    expectApproved();
  });

  it('stops polling when the waiting screen is gone', async () => {
    const screen = await renderScreen(PendingScreen);
    await flush();
    await screen.unmount();
    backend.onPath(profiles, (req) => restRowsResponse(req, [approved]));
    await advance(30_000);
    expect(router.replace).not.toHaveBeenCalled();
    expect(useDriverStore.getState().profile).toMatchObject(waiting);
  });
});

it.each(['focus', 'foreground'] as const)('enters immediately on %s', async (via) => {
  await returnAfterApproval(via);
  expectApproved();
});

it('ignores a late unsent row after a newer approval', async () => {
  let finish!: () => void;
  backend.onPath(profiles, (req) => new Promise<Response>((resolve) => {
    finish = () => resolve(restRowsResponse(req, [{ ...waiting, status: 'pending_verification' }]));
  }));
  const screen = await renderScreen(PendingScreen);
  await flush();
  backend.onPath(profiles, (req) => restRowsResponse(req, [approved]));
  await advance(15_000);
  expectApproved();
  await screen.unmount();
  finish();
  await flush();
  expectApproved();
});

it('ignores an approval already in flight at unmount', async () => {
  let finish!: () => void;
  backend.onPath(profiles, (req) => new Promise<Response>((resolve) => {
    finish = () => resolve(restRowsResponse(req, [approved]));
  }));
  const screen = await renderScreen(PendingScreen);
  await flush();
  await screen.unmount();
  finish();
  await flush();
  expect(router.replace).not.toHaveBeenCalled();
  expect(useDriverStore.getState().profile).toMatchObject(waiting);
});

it('does not let a late reply override a newer Realtime profile', async () => {
  let finish!: () => void;
  backend.onPath(profiles, req => new Promise<Response>(resolve => {
    finish = () => resolve(restRowsResponse(req, [{ ...waiting, status: 'pending_verification' }]));
  }));
  await renderScreen(PendingScreen);
  await flush();
  await act(async () => { useDriverStore.getState().setProfile(approved as DriverProfile); });
  await act(async () => { finish(); });
  await flush();
  expect(router.replace).not.toHaveBeenCalled();
  expect(useDriverStore.getState().profile).toMatchObject(approved);
});

it('does not keep invalidating a slow poll on every tick', async () => {
  const replies: (() => void)[] = [];
  backend.onPath(profiles, req => new Promise<Response>(resolve => {
    replies.push(() => resolve(restRowsResponse(req, [approved])));
  }));
  await renderScreen(PendingScreen);
  await flush();
  await advance(30000);
  expect(replies).toHaveLength(2);
  await act(async () => { replies[1]!(); });
  await flush();
  expectApproved();
  await act(async () => { replies[0]!(); });
  await flush();
  expectApproved();
});

it('pauses the interval in the background and reads on return', async () => {
  await renderScreen(PendingScreen);
  await flush();
  const count = () => backend.requests.filter(req => req.path.startsWith(profiles)).length;
  expect(count()).toBe(1);
  await act(async () => { for (const listener of listeners) listener('background'); });
  await advance(45000);
  expect(count()).toBe(1);
  await act(async () => { for (const listener of listeners) listener('active'); });
  await flush();
  expect(count()).toBe(2);
});

// TG-3: the screen looked for the reason in admin_actions, which only admins can read, so no
// rejected applicant ever saw it. It asks for the reason of its own application now (00822).
describe('a rejected application says why (TG-3)', () => {
  const rejected = { ...waiting, status: 'rejected' } as const;
  const asked = () => backend.requests.filter((req) => req.path === '/rest/v1/rpc/get_my_driver_rejection_reason');
  const answer = (respond: () => Response) => backend.onPath('/rest/v1/rpc/get_my_driver_rejection_reason', respond);
  const show = async () => {
    backend.onPath(profiles, (req) => restRowsResponse(req, [rejected]));
    await renderScreen(PendingScreen);
    await flush();
    expect(screenText()).toContain(tr('onboarding.rejected_title', { ns: 'driver' }));
  };

  it('shows the reason the panel wrote, and never reads the actions of the admins', async () => {
    answer(() => json('La licencia está vencida'));
    await show();
    expect(screenText()).toContain('La licencia está vencida');
    expect(backend.requests.some((req) => req.path.startsWith('/rest/v1/admin_actions'))).toBe(false);
  });

  it('keeps the reason on screen while it asks again, and when a later read fails', async () => {
    answer(() => json('La licencia está vencida'));
    await show();
    answer(() => json({ message: 'timeout' }, { status: 500 }));
    await advance(15_000);
    expect(asked().length).toBeGreaterThan(1);
    expect(screenText()).toContain('La licencia está vencida');
  });

  it.each([
    ['a rejection without a reason', () => json(null)],
    ['a server without 00822', () => json({ code: 'PGRST202', message: 'no function' }, { status: 404 })],
  ])('shows the screen without a reason: %s', async (_, respond) => {
    answer(respond);
    await show();
    expect(screenText()).toContain(tr('onboarding.resubmit_docs', { ns: 'driver' }));
    expect(screenText()).not.toMatch(/null|no function/);
  });

  it('drops the reason when the application goes back to review', async () => {
    answer(() => json('La licencia está vencida'));
    await show();
    backend.onPath(profiles, (req) => restRowsResponse(req, [waiting]));
    await advance(15_000);
    expect(screenText()).toContain(tr('onboarding.pending_review', { ns: 'driver' }));
    backend.onPath(profiles, (req) => restRowsResponse(req, [rejected]));
    answer(() => json(null));
    await advance(15_000);
    expect(screenText()).toContain(tr('onboarding.rejected_title', { ns: 'driver' }));
    expect(screenText()).not.toContain('La licencia está vencida');
  });
});
