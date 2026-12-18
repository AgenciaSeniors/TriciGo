import { act } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SUPPORT_PHONE_CACHE_KEY } from '@tricigo/utils';
import { flush, renderScreen } from '@tricigo/screen-test/dom';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import { installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { useSupportPhone } from '@/hooks/useSupportPhone';

const first = '+12025550101';
const next = '+12025550102';
const contact = (phone: string | null) => json({ phone });
const offline = () => json({ message: 'Offline' }, { status: 503 });
const cached = () => AsyncStorage.getItem(SUPPORT_PHONE_CACHE_KEY);
let replies: Array<Response | Promise<Response>>;
const listeners = new Set<(state: AppStateStatus) => void>();

// Observe just the public operator lookup, without opening a ticket or a link.
function Subscriber() {
  const { phone, loading } = useSupportPhone();
  return <span>{phone ?? 'none'} {loading ? 'pending' : 'ready'}</span>;
}

function hold<T>() {
  let release!: (value: T) => void;
  const pending = new Promise<T>(resolve => { release = resolve; });
  return {
    pending,
    finish: async (value: T) => {
      await act(async () => { release(value); });
      await flush();
    },
  };
}

beforeEach(() => {
  listeners.clear();
  vi.spyOn(AppState, 'addEventListener').mockImplementation((event, listener) => {
    if (event === 'change') listeners.add(listener);
    return { remove: () => { listeners.delete(listener); } };
  });
  replies = [];
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/rpc/get_support_contact', () => replies.shift() ?? offline());
});

afterEach(() => { vi.restoreAllMocks(); });

async function focus() {
  await act(async () => { refocusScreens(); });
  await flush();
}

it('refreshes on return, then retains the new operator when offline', async () => {
  replies.push(contact(first), contact(next), offline());
  const { container } = await renderScreen(Subscriber);
  expect(container.textContent).toBe(first + ' ready');
  await focus();
  expect(container.textContent).toBe(next + ' ready');
  await focus();
  expect(replies).toHaveLength(0);
  expect(container.textContent).toBe(next + ' ready');
  expect(await cached()).toBe(next);
});

it('clears a cached operator when the app resumes and none is available', async () => {
  replies.push(contact(first), contact(null));
  const { container } = await renderScreen(Subscriber);
  await act(async () => { listeners.forEach(fn => fn('background')); });
  expect(container.textContent).toBe(first + ' ready');
  expect(replies).toHaveLength(1);
  await act(async () => { listeners.forEach(fn => fn('active')); });
  await flush();
  expect(container.textContent).toBe('none ready');
  expect(await cached()).toBeNull();
});

it.each([first, null])('discards a late answer of %s after a different screen gets the current operator', async old => {
  const delayed = hold<Response>();
  replies.push(delayed.pending, contact(next), offline());
  const previous = await renderScreen(Subscriber);
  await previous.unmount();
  const current = await renderScreen(Subscriber);
  expect(current.container.textContent).toBe(next + ' ready');
  await delayed.finish(contact(old));
  expect(await cached()).toBe(next);
  await current.unmount();
  const reopened = await renderScreen(Subscriber);
  expect(reopened.container.textContent).toBe(next + ' ready');
});

it('keeps mounted views in sync and ignores a superseded removal', async () => {
  const delayed = hold<Response>();
  replies.push(contact(first), delayed.pending, contact(next));
  const earlier = await renderScreen(Subscriber);
  await focus();
  const later = await renderScreen(Subscriber);
  await delayed.finish(contact(null));
  expect(earlier.container.textContent).toBe(next + ' ready');
  expect(later.container.textContent).toBe(next + ' ready');
  expect(await cached()).toBe(next);
});

it('keeps a slow previous write from rolling back a newer operator', async () => {
  const gate = hold<void>();
  const save = AsyncStorage.setItem;
  vi.spyOn(AsyncStorage, 'setItem').mockImplementationOnce(async (key, value) => {
    await gate.pending;
    await save(key, value);
  });
  replies.push(contact(first), contact(next));
  const previous = await renderScreen(Subscriber);
  expect(AsyncStorage.setItem).toHaveBeenCalledWith(SUPPORT_PHONE_CACHE_KEY, first);
  await previous.unmount();
  const current = await renderScreen(Subscriber);
  await gate.finish();
  expect(current.container.textContent).toBe(next + ' ready');
  expect(await cached()).toBe(next);
});

it('shows the cached phone while the public lookup is pending', async () => {
  await AsyncStorage.setItem(SUPPORT_PHONE_CACHE_KEY, first);
  const delayed = hold<Response>();
  replies.push(delayed.pending);
  const { container } = await renderScreen(Subscriber);
  expect(container.textContent).toBe(first + ' pending');
  await delayed.finish(contact(next));
  expect(container.textContent).toBe(next + ' ready');
});

it('does not replace a confirmed absence with a delayed cache read', async () => {
  const delayed = hold<string | null>();
  vi.spyOn(AsyncStorage, 'getItem').mockImplementationOnce(() => delayed.pending);
  replies.push(contact(null));
  const { container } = await renderScreen(Subscriber);
  await delayed.finish(first);
  expect(container.textContent).toBe('none ready');
});

it('makes one foreground lookup for two mounted views and shows a live answer even if caching fails', async () => {
  replies.push(contact(first), contact(first), contact(next), contact(null));
  const a = await renderScreen(Subscriber);
  const b = await renderScreen(Subscriber);
  vi.spyOn(AsyncStorage, 'setItem').mockRejectedValueOnce(new Error('Storage unavailable'));
  await act(async () => { listeners.forEach(fn => fn('active')); });
  await flush();
  expect(replies).toHaveLength(1);
  expect(a.container.textContent).toBe(next + ' ready');
  expect(b.container.textContent).toBe(next + ' ready');
});
