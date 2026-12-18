// TG-171. Exercise the real foreground subscription and the HTTP service.
import { act } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import TrustedContactsScreen from '../../../app/profile/trusted-contacts';

const rider = '22222222-2222-4222-8222-222222222222';
const path = '/rest/v1/trusted_contacts';
const rows = (name: string) => json([{
  id: 'fixture', user_id: rider, name, phone: '', relationship: '', auto_share: false, is_emergency: false,
}]);
const failed = () => json({ message: 'contacts offline' }, { status: 400 });
let backend: FakeSupabase;
const listeners = new Set<(state: AppStateStatus) => void>();

beforeEach(() => {
  listeners.clear();
  vi.spyOn(AppState, 'addEventListener').mockImplementation((event, listener) => {
    if (event === 'change') listeners.add(listener);
    return { remove: () => { listeners.delete(listener); } };
  });
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath(path, () => rows('Initial fixture'));
  useAuthStore.setState({ user: { id: rider, role: 'customer' } as never, isAuthenticated: true, isLoading: false });
});

afterEach(() => { vi.restoreAllMocks(); });

async function resume() {
  const reads = () => backend.requests.filter(req => req.path.startsWith(path)).length;
  const before = reads();
  await act(async () => { listeners.forEach(notify => notify('background')); });
  await flush();
  expect(reads()).toBe(before);
  await act(async () => { listeners.forEach(notify => notify('active')); });
  await flush();
  expect(reads()).toBe(before + 1);
}

async function holdFocusRead() {
  let release!: (response: Response) => void;
  const pending = new Promise<Response>(resolve => { release = resolve; });
  let started = false;
  backend.onPath(path, () => { started = true; return pending; });
  await act(async () => { refocusScreens(); });
  await waitFor(() => expect(started).toBe(true));
  return async (response: Response) => {
    await act(async () => { release(response); });
    await flush();
  };
}

describe('Trusted contacts after the rider returns to the foreground', () => {
  it('replaces the stored list with the current result', async () => {
    await renderScreen(TrustedContactsScreen);
    await waitFor(() => expect(screenText()).toContain('Initial fixture'));
    backend.onPath(path, () => rows('Current fixture'));
    await resume();
    expect(screenText()).toContain('Current fixture');
    expect(screenText()).not.toContain('Initial fixture');
  });

  it('shows the empty state when the last contact is gone', async () => {
    await renderScreen(TrustedContactsScreen);
    await waitFor(() => expect(screenText()).toContain('Initial fixture'));
    backend.onPath(path, () => json([]));
    await resume();
    expect(screenText()).toContain(tr('trusted_contacts.no_contacts_desc'));
    expect(screenText()).not.toContain('Initial fixture');
  });

  it('offers retry instead of presenting stale rows after a failed read', async () => {
    await renderScreen(TrustedContactsScreen);
    await waitFor(() => expect(screenText()).toContain('Initial fixture'));
    backend.onPath(path, failed);
    await resume();
    expect(getButton(tr('retry'))).toBeTruthy();
    expect(screenText()).not.toContain('Initial fixture');
  });

  it('keeps the current failure visible when an older success arrives last', async () => {
    await renderScreen(TrustedContactsScreen);
    await waitFor(() => expect(screenText()).toContain('Initial fixture'));
    const finishOlderRead = await holdFocusRead();
    backend.onPath(path, failed);
    await resume();
    expect(getButton(tr('retry'))).toBeTruthy();
    await finishOlderRead(rows('Stale fixture'));
    expect(getButton(tr('retry'))).toBeTruthy();
    expect(screenText()).not.toContain('Stale fixture');
  });
});
