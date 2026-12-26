// ============================================================
// TG-390: only the newest read of a profile list decides what the screen shows.
//
// On a bad connection a list is read twice before the first answer arrives (the
// app comes back to the front, a ride is created, the list is pulled). The older
// read then ended last and won: its failure replaced a loaded list with the error
// screen, and its rows brought back what was there before.
//
// Also: after "Reintentar", Recurring rides said "you have none" until the retry
// answered.
//
// The same for the rider's own save or delete in Saved places: a read from before
// it brought the old list back, and the next save wrote that whole list to the
// server, without the place just added.
// ============================================================

import { act, type ComponentType } from 'react';
import { Alert, type AlertButton } from 'react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, getByText, getField, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { recentAddressService } from '@/services/recentAddresses';
import { useAuthStore } from '@/stores/auth.store';
import HelpScreen from '../../../app/profile/help';
import RecurringRidesScreen from '../../../app/profile/recurring-rides';
import SavedLocationsScreen from '../../../app/profile/saved-locations';

// The sheet's callback starts the read that follows a created ride, and a list's
// refresh control the one of a pull: a test calls them as the app would.
const app = vi.hoisted(() => ({ onCreated: () => {}, pull: () => {}, pulling: false }));
vi.mock('@/components/CreateRecurringRideSheet', () => ({
  CreateRecurringRideSheet: (props: { onCreated: () => void }) => { app.onCreated = props.onCreated; return null; },
}));
vi.mock('@/components/EditRecurringRideSheet', () => ({ EditRecurringRideSheet: () => null }));
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const React = await import('react');
  type Props = { refreshControl?: { props: { onRefresh: () => void; refreshing: boolean } } };
  const withPull = (List: unknown) => (props: Props) => {
    if (props.refreshControl) {
      app.pull = props.refreshControl.props.onRefresh;
      app.pulling = props.refreshControl.props.refreshing;
    }
    return React.createElement(List as never, props);
  };
  return { ...rn, FlatList: withPull(rn.FlatList), ScrollView: withPull(rn.ScrollView) };
});

const USER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba', role: 'customer', level: 'bronce', is_active: true };

const ticket = (subject: string) => ({ id: subject, user_id: USER.id, subject, status: 'open', category: 'other', created_at: '2026-12-10T15:00:00Z' });
const ride = (pickup: string, status = 'active') => ({
  id: pickup, customer_id: USER.id, pickup_address: pickup, dropoff_address: 'Calle 23, La Habana', status,
  days_of_week: [1], time_of_day: '08:00', next_occurrence_at: null, created_at: '2026-12-10T15:00:00Z',
});
const profile = (...labels: string[]) => ({
  id: 'cp-1', user_id: USER.id, default_payment_method: 'cash',
  saved_locations: labels.map((label) => ({ label, address: 'Calle 23, La Habana', latitude: 23.1, longitude: -82.4 })),
});

interface Route {
  name: string;
  Screen: ComponentType;
  endpoint: string;
  /** The rows of an answer that holds one item called `name`. */
  rows: (name: string) => unknown[];
  /** Starts another read of the open screen. */
  readAgain: () => void;
}
const ROUTES: Route[] = [
  { name: 'help', Screen: HelpScreen, endpoint: 'support_tickets', rows: (n) => [ticket(n)], readAgain: () => refocusScreens() },
  { name: 'recurring-rides', Screen: RecurringRidesScreen, endpoint: 'recurring_rides', rows: (n) => [ride(n)], readAgain: () => app.onCreated() },
  { name: 'saved-locations', Screen: SavedLocationsScreen, endpoint: 'customer_profiles', rows: (n) => [profile(n)], readAgain: () => useAuthStore.getState().setUser({ ...USER } as never) },
  { name: 'saved-locations, pulled', Screen: SavedLocationsScreen, endpoint: 'customer_profiles', rows: (n) => [profile(n)], readAgain: () => app.pull() },
];

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/feature_flags', (req) => restRowsResponse(req, [{ value: true }]));
  await backend.signIn({ id: USER.id, phone: USER.phone });
  useAuthStore.getState().setUser(USER as never);
});

const retry = () => queryAllButtons(tr('retry'));
const down = () => json({ code: 'PGRST002', message: 'schema cache', details: null, hint: null }, { status: 503 });

/** Holds every read of `endpoint` until the test answers it, in the order they started. */
function holdReads(endpoint: string) {
  const reads: { rows: (rows: unknown[]) => Promise<void>; fail: () => Promise<void> }[] = [];
  backend.onPath(`/rest/v1/${endpoint}`, (req: FakeRequest) => new Promise<Response>((resolve) => {
    const settle = async (res: Response) => { await act(async () => { resolve(res); }); await flush(); };
    reads.push({ rows: (rows) => settle(json(rows)), fail: () => settle(down()) });
    if (req.method !== 'GET') resolve(json([]));
  }));
  return reads;
}

/** The open screen with an older and a newer read, both without an answer. */
async function openWithTwoReads({ Screen, endpoint, readAgain }: Route) {
  const reads = holdReads(endpoint);
  await renderScreen(Screen);
  await waitFor(() => expect(reads.length).toBeGreaterThan(0));
  const first = reads.length;
  await act(async () => { readAgain(); });
  await waitFor(() => expect(reads.length).toBe(first + 1));
  return { older: reads.slice(0, first), newer: reads[first]! };
}

describe.each(ROUTES)('$name: an older read that ends after a newer one', (route) => {
  it('does not replace the list with its failure', async () => {
    const { older, newer } = await openWithTwoReads(route);
    await newer.rows(route.rows('Nuevo'));
    expect(screenText()).toContain('Nuevo');
    for (const read of older) await read.fail();
    expect(retry()).toHaveLength(0);
    expect(screenText()).toContain('Nuevo');
  });

  it('does not bring back its older rows', async () => {
    const { older, newer } = await openWithTwoReads(route);
    await newer.rows(route.rows('Nuevo'));
    for (const read of older) await read.rows(route.rows('Viejo'));
    expect(screenText()).toContain('Nuevo');
    expect(screenText()).not.toContain('Viejo');
  });
});

describe('Recurring rides', () => {
  const none = () => tr('recurring.empty', { ns: 'rider' });

  it('does not say there are none while a retry is pending, and a retry that fails offers another', async () => {
    backend.onPath('/rest/v1/recurring_rides', down);
    await renderScreen(RecurringRidesScreen);
    await waitFor(() => expect(retry()).toHaveLength(1));
    const reads = holdReads('recurring_rides');
    await press(retry()[0]!);
    await waitFor(() => expect(reads).toHaveLength(1));
    expect(retry()).toHaveLength(0);
    expect(screenText()).not.toContain(none());
    await reads[0]!.fail();
    expect(retry()).toHaveLength(1);
    expect(screenText()).not.toContain(none());

    await press(retry()[0]!);
    await waitFor(() => expect(reads).toHaveLength(2));
    await reads[1]!.rows([]);
    expect(retry()).toHaveLength(0);
    expect(screenText()).toContain(none());
  });

  it.each([
    ['pause', () => [ride('Parque Central', 'paused')], () => tr('recurring.resume', { ns: 'rider' })],
    ['delete', () => [], none],
  ] as const)('reads the list again after a %s, and a read from before it changes nothing', async (action, after, shown) => {
    const { older, newer } = await openWithTwoReads(ROUTES[1]!);
    await newer.rows([ride('Parque Central')]);

    const alert = vi.spyOn(Alert, 'alert');
    backend.onPath('/rest/v1/recurring_rides', () => json(after()));
    await press(getByText(tr(`recurring.${action}`, { ns: 'rider' })));
    if (action === 'delete') {
      const buttons = alert.mock.calls.at(-1)![2] as AlertButton[];
      await act(async () => { buttons.find((b) => b.style === 'destructive')!.onPress!(); });
    }
    await waitFor(() => expect(screenText()).toContain(shown()));
    for (const read of older) await read.rows([ride('Parque Central')]);
    expect(screenText()).toContain(shown());
  });

  it('a pull shows the new list, and a pull that fails offers the retry', async () => {
    backend.onPath('/rest/v1/recurring_rides', () => json([ride('Parque Central')]));
    await renderScreen(RecurringRidesScreen);
    await waitFor(() => expect(screenText()).toContain('Parque Central'));
    backend.onPath('/rest/v1/recurring_rides', () => json([ride('Hotel Nacional')]));
    await act(async () => { app.pull(); });
    await waitFor(() => expect(screenText()).toContain('Hotel Nacional'));
    backend.onPath('/rest/v1/recurring_rides', down);
    await act(async () => { app.pull(); });
    await waitFor(() => expect(retry()).toHaveLength(1));
  });
});

describe('Saved places: a pull', () => {
  it('that fails says nothing, and leaves the first read, still pending, to decide', async () => {
    const { older, newer: pulled } = await openWithTwoReads(ROUTES[3]!);
    await pulled.fail();
    expect(retry()).toHaveLength(0);
    expect(screenText()).not.toContain(tr('profile.no_saved_locations'));
    await older[0]!.rows([profile('Casa de Ana')]);
    expect(screenText()).toContain('Casa de Ana');

    const reads = holdReads('customer_profiles');
    await act(async () => { app.pull(); });
    await waitFor(() => expect(reads).toHaveLength(1));
    await reads[0]!.fail();
    expect(retry()).toHaveLength(0);
    expect(screenText()).toContain('Casa de Ana');
  });

  it('that ends after a newer load does not bring back its older rows', async () => {
    backend.onPath('/rest/v1/customer_profiles', () => json([profile('Casa')]));
    await renderScreen(SavedLocationsScreen);
    await waitFor(() => expect(screenText()).toContain('Casa'));
    const reads = holdReads('customer_profiles');
    await act(async () => { app.pull(); });
    await waitFor(() => expect(reads).toHaveLength(1));
    await act(async () => { useAuthStore.getState().setUser({ ...USER } as never); });
    await waitFor(() => expect(reads).toHaveLength(2));
    await reads[1]!.rows([profile('Nuevo')]);
    await reads[0]!.rows([profile('Viejo')]);
    expect(screenText()).toContain('Nuevo');
    expect(screenText()).not.toContain('Viejo');
  });
});

describe('Saved places: a read from before a save or a delete', () => {
  const PATH = '/rest/v1/customer_profiles';
  /** What the server holds: a write changes it, and a read answers what it held when it started. */
  let stored: ReturnType<typeof profile>;
  let write: 'ok' | 'fail' | 'hold';
  let sent: string[][];
  let releaseWrite: (() => Promise<void>)[];
  let held: { answer: () => Promise<void>; fail: () => Promise<void> }[] | null;

  const settling = (resolve: (res: Response) => void) => async (res: Response) => {
    await act(async () => { resolve(res); });
    await flush();
  };

  beforeEach(async () => {
    stored = profile('Casa', 'Gimnasio');
    write = 'ok';
    sent = [];
    releaseWrite = [];
    held = null;
    await recentAddressService.add('Avenida 5ta, Playa', 23.12, -82.43);
    await recentAddressService.add('Calzada de Güines, San Miguel', 23.09, -82.33);
    backend.onPath(PATH, (req) => {
      if (req.method === 'PATCH') {
        const body = req.body as Pick<typeof stored, 'saved_locations'>;
        sent.push(body.saved_locations.map((l) => l.label));
        if (write === 'fail') return down();
        const commit = () => { stored = { ...stored, ...body }; return json(stored); };
        if (write === 'ok') return commit();
        return new Promise<Response>((resolve) => { releaseWrite.push(() => settling(resolve)(commit())); });
      }
      const rows = json([stored]);
      if (!held) return rows;
      const reads = held;
      return new Promise<Response>((resolve) => {
        reads.push({ answer: () => settling(resolve)(rows), fail: () => settling(resolve)(down()) });
      });
    });
    await renderScreen(SavedLocationsScreen);
    await waitFor(() => expect(screenText()).toContain('Gimnasio'));
  });

  const pull = () => act(async () => { app.pull(); });
  const reload = () => act(async () => { useAuthStore.getState().setUser({ ...USER } as never); });
  /** Starts reads and holds their answers. */
  async function hold(...starts: (() => Promise<void>)[]) {
    held = [];
    for (const [i, start] of starts.entries()) {
      await start();
      await waitFor(() => expect(held).toHaveLength(i + 1));
    }
    return held;
  }

  /** Adds a place through the form, as the rider does, at one of the recent addresses. */
  async function add(label: string, address = 'Avenida 5ta, Playa') {
    const writes = sent.length;
    await press(getButton(tr('profile.add_location')));
    await typeInto(getField(tr('profile.location_label')), label);
    await act(async () => getField(tr('profile.location_address_placeholder')).focus());
    await press(await waitFor(() => getByText(address)));
    await press(getButton(tr('save')));
    await waitFor(() => expect(sent).toHaveLength(writes + 1));
    await flush();
  }
  async function remove(index: number) {
    const writes = sent.length;
    const alert = vi.spyOn(Alert, 'alert');
    await press(queryAllButtons(tr('delete'))[index]!);
    const buttons = alert.mock.calls.at(-1)![2] as AlertButton[];
    await act(async () => { void buttons.find((b) => b.style === 'destructive')!.onPress!(); });
    await waitFor(() => expect(sent).toHaveLength(writes + 1));
    await flush();
  }
  /** The labels in the list, in order: each row has one delete button. */
  const rows = () => queryAllButtons(tr('delete')).length;

  describe.each([['a pull', pull], ['a load', reload]])('%s', (_, start) => {
    it('does not hide the place just added', async () => {
      const [old] = await hold(start);
      await add('Casa de Ana');
      expect(rows()).toBe(3);
      await old!.answer();
      expect(rows()).toBe(3);
    });

    it('does not take the place just added out of the next save', async () => {
      const [old] = await hold(start);
      await add('Casa de Ana');
      await old!.answer();
      await add('Taller', 'Calzada de Güines, San Miguel');
      expect(sent).toEqual([['Casa', 'Gimnasio', 'Casa de Ana'], ['Casa', 'Gimnasio', 'Casa de Ana', 'Taller']]);
    });

    it('does not bring back the place just deleted', async () => {
      const [old] = await hold(start);
      await remove(1);
      await old!.answer();
      expect(rows()).toBe(1);
      expect(screenText()).not.toContain('Gimnasio');
    });

    it('does not put the place just deleted into the next save', async () => {
      const [old] = await hold(start);
      await remove(1);
      await old!.answer();
      await add('Casa de Ana');
      expect(sent).toEqual([['Casa'], ['Casa', 'Casa de Ana']]);
    });

    it('that fails after the write shows no error', async () => {
      const [old] = await hold(start);
      await remove(1);
      await old!.fail();
      expect(retry()).toHaveLength(0);
      expect(rows()).toBe(1);
    });

    it('does not leave the screen loading, nor the spinner turning, when the write ends', async () => {
      stored = profile('Casa');
      await pull();
      await waitFor(() => expect(rows()).toBe(1));
      const [old] = await hold(start);
      await remove(0);
      expect(app.pulling).toBe(false);
      expect(screenText()).toContain(tr('profile.no_saved_locations'));
      await old!.answer();
      expect(app.pulling).toBe(false);
      expect(screenText()).toContain(tr('profile.no_saved_locations'));
    });

    it('still changes the list when the write failed', async () => {
      stored = profile('Casa', 'Oficina');
      const [old] = await hold(start);
      write = 'fail';
      await remove(1);
      expect(screenText()).toContain('Gimnasio');
      await old!.answer();
      expect(screenText()).toContain('Oficina');
      expect(screenText()).not.toContain('Gimnasio');
      expect(app.pulling).toBe(false);
    });
  });

  it('a read that starts while the write is being sent is from before it too', async () => {
    write = 'hold';
    await remove(1);
    const [during] = await hold(pull);
    await releaseWrite[0]!();
    expect(rows()).toBe(1);
    await during!.answer();
    expect(rows()).toBe(1);
    expect(app.pulling).toBe(false);
  });

  it('a read that starts after the write does change the list, and its spinner is its own', async () => {
    const [old] = await hold(pull);
    await remove(1);
    stored = profile('Casa', 'Oficina', 'Mercado');
    const reads = held!;
    await pull();
    await waitFor(() => expect(reads).toHaveLength(2));
    expect(app.pulling).toBe(true);
    await old!.answer();
    expect(app.pulling).toBe(true);
    expect(rows()).toBe(1);
    await reads[1]!.answer();
    expect(app.pulling).toBe(false);
    expect(rows()).toBe(3);
    expect(screenText()).toContain('Mercado');
  });
});
