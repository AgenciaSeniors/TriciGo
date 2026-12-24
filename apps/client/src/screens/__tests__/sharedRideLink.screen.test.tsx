// TG-13 item 6. This mounts the mobile handler in isolation. Current public
// links open /track/share on the web, outside this screen and its navigator.
import { act, useState } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { flush, getButton, getByText, press, queryAllByText, renderScreen } from '@tricigo/screen-test/dom';
import { router, setSearchParams } from '@tricigo/screen-test/expo-router';
import { installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import RideShareTokenScreen from '../../../app/ride/share/[token]';

const ride = { id: 'ride-a', status: 'in_progress' };
const loading = () => tr('deeplink.loading', { ns: 'rider' });
const missing = () => tr('deeplink.ride_not_found', { ns: 'rider' });
let backend: FakeSupabase;
let refresh: () => void;

// Change the route parameter without remounting the navigator's child.
function Host() {
  const [, setTick] = useState(0);
  refresh = () => setTick(n => n + 1);
  return <RideShareTokenScreen />;
}

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/ride_waypoints', () => json([]));
  setSearchParams({ token: 'example-a' });
});

function holdFirstRead() {
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>(resolve => { finish = resolve; });
  backend.onPath('/rest/v1/rides', req => {
    const query = new URLSearchParams(req.path.split('?')[1]);
    if (query.get('share_token') === 'eq.example-a') return pending;
    return restRowsResponse(req, query.get('id') === 'eq.ride-a' ? [ride] : []);
  });
  return async (rows: unknown[]) => {
    await act(async () => { finish(json(rows)); });
    await flush();
  };
}

describe('shared ride link in the rider app', () => {
  it('offers Home without a lookup when the parameter is absent', async () => {
    setSearchParams({});
    await renderScreen(Host);
    expect(getByText(missing())).toBeTruthy();
    expect(backend.requests).toHaveLength(0);
    await press(getButton(tr('common.go_home', { ns: 'rider' })));
    expect(router.replace.mock.calls).toEqual([['/(tabs)']]);
  });

  it('leaves loading for a missing result without requesting the detail', async () => {
    const settle = holdFirstRead();
    await renderScreen(Host);
    expect(getByText(loading())).toBeTruthy();
    await settle([]);
    expect(getByText(missing())).toBeTruthy();
    expect(queryAllByText(loading())).toHaveLength(0);
    expect(backend.requests).toHaveLength(1);
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('replaces the loading route exactly once after a successful detail read', async () => {
    const settle = holdFirstRead();
    await renderScreen(Host);
    expect(router.replace).not.toHaveBeenCalled();
    await settle([{ id: ride.id }]);
    expect(backend.requests.every(r => r.method === 'GET')).toBe(true);
    expect(router.replace.mock.calls).toEqual([['/ride/ride-a']]);
    expect(router.push).not.toHaveBeenCalled();
  });

  it('ignores an older successful response after switching to a missing link', async () => {
    const settle = holdFirstRead();
    await renderScreen(Host);
    setSearchParams({ token: 'example-b' });
    await act(async () => { refresh(); });
    await flush();
    expect(getByText(missing())).toBeTruthy();
    await settle([{ id: ride.id }]);
    expect(getByText(missing())).toBeTruthy();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('does not reopen a ride after the handler has unmounted', async () => {
    const settle = holdFirstRead();
    const screen = await renderScreen(Host);
    await screen.unmount();
    await settle([{ id: ride.id }]);
    expect(router.replace).not.toHaveBeenCalled();
  });
});

it('keeps a server outage distinct from an invalid link', async () => {
  backend.onPath('/rest/v1/rides', () => json({ message: 'Unavailable' }, { status: 503 }));
  await renderScreen(Host);
  await flush();
  expect(queryAllByText(tr('deeplink.ride_not_found_desc', { ns: 'rider' }))).toHaveLength(0);
});

it('replaces a missing result with loading while checking another link', async () => {
  const settle = holdFirstRead();
  setSearchParams({ token: 'example-b' });
  await renderScreen(Host);
  await flush();
  expect(getByText(missing())).toBeTruthy();
  setSearchParams({ token: 'example-a' });
  await act(async () => { refresh(); });
  await flush();
  try {
    expect(getByText(loading())).toBeTruthy();
    expect(queryAllByText(missing())).toHaveLength(0);
  } finally {
    await settle([]);
  }
});

it('retries the same link after 503 and navigates only after the successful lookup', async () => {
  backend.onPath('/rest/v1/rides', () => json({ message: 'Unavailable' }, { status: 503 }));
  await renderScreen(Host);
  await flush();
  expect(getByText(tr('deeplink.lookup_failed', { ns: 'rider' }))).toBeTruthy();
  const settle = holdFirstRead();
  await press(getButton('Reintentar'));
  await flush();
  expect(getByText(loading())).toBeTruthy();
  expect(router.replace).not.toHaveBeenCalled();
  await settle([{ id: ride.id }]);
  expect(router.replace.mock.calls).toEqual([['/ride/ride-a']]);
});
