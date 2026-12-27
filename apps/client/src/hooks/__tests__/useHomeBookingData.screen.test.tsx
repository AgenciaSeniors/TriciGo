import { act, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import { emptyRestResponse, installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { useHomeBookingData } from '../useHomePromo';

const RIDER = '11111111-1111-4111-8111-111111111111';
const OTHER_RIDER = '22222222-2222-4222-8222-222222222222';

interface PendingRead {
  respond: (response: Response) => void;
}

let promos: PendingRead[];
let history: PendingRead[];
let data: ReturnType<typeof useHomeBookingData>;
let navigate: (props: { userId: string; onHome: boolean }) => void;

function Probe() {
  const [props, setProps] = useState({ userId: RIDER, onHome: true });
  navigate = setProps;
  data = useHomeBookingData(props.userId, props.onHome);
  return null;
}

const move = (userId: string, onHome: boolean) => act(async () => { navigate({ userId, onHome }); });
const answer = (read: PendingRead, response: Response) => act(async () => { read.respond(response); });

const appListeners = new Set<(state: AppStateStatus) => void>();
const app = (state: AppStateStatus) => act(async () => { [...appListeners].forEach((listener) => listener(state)); });

afterEach(() => { vi.restoreAllMocks(); });

beforeEach(() => {
  appListeners.clear();
  vi.spyOn(AppState, 'addEventListener').mockImplementation((event, listener) => {
    if (event === 'change') appListeners.add(listener as (state: AppStateStatus) => void);
    return { remove: () => { appListeners.delete(listener as (state: AppStateStatus) => void); } };
  });
  promos = [];
  history = [];
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/get_active_promotions', () => new Promise<Response>((respond) => {
    promos.push({ respond });
  }));
  backend.onPath('/rest/v1/rides', () => new Promise<Response>((respond) => {
    history.push({ respond });
  }));
});

async function mount() {
  const screen = await renderScreen(Probe);
  await waitFor(() => {
    expect(promos).toHaveLength(1);
    expect(history).toHaveLength(1);
  });
  return screen;
}

describe('home booking reads survive navigation, but not replacement', () => {
  it('accepts both pending reads in booking without another request', async () => {
    await mount();
    await move(RIDER, false);
    expect(data.lastRide).toBeUndefined();
    await answer(history[0]!, json([]));
    expect(data.lastRide).toBeNull();
    await answer(promos[0]!, json([{ code: 'LATE25' }]));
    expect(data.homePromoCode).toBe('LATE25');
    expect(promos).toHaveLength(1);
    expect(history).toHaveLength(1);
  });

  it('keeps a failed history distinct from a successful empty history', async () => {
    await mount();
    await move(RIDER, false);
    await answer(promos[0]!, json([{ code: 'LATE25' }]));
    await answer(history[0]!, json({ code: 'XX000', message: 'boom' }, { status: 400 }));
    expect(data.lastRide).toBeUndefined();
    expect(data.homePromoCode).toBeNull();
  });

  it('discards both replaced reads when home starts new ones', async () => {
    await mount();
    await move(RIDER, false);
    await move(RIDER, true);
    await waitFor(() => {
      expect(promos).toHaveLength(2);
      expect(history).toHaveLength(2);
    });
    await move(RIDER, false);
    await answer(promos[0]!, json([{ code: 'OLD25' }]));
    await answer(history[0]!, json([]));
    expect(data.activePromos).toEqual([]);
    expect(data.lastRide).toBeUndefined();
    await answer(promos[1]!, json([{ code: 'CURRENT25' }]));
    await answer(history[1]!, json([]));
    expect(data.homePromoCode).toBe('CURRENT25');
  });

  it('rejects old reads after switching accounts and back during booking', async () => {
    await mount();
    await move(OTHER_RIDER, false);
    await move(RIDER, false);
    await answer(promos[0]!, json([{ code: 'OLD25' }]));
    await answer(history[0]!, json([]));
    expect(data.activePromos).toEqual([]);
    expect(data.lastRide).toBeUndefined();
    expect(data.homePromoCode).toBeNull();
    expect(promos).toHaveLength(1);
    expect(history).toHaveLength(1);
  });

  it('clears resolved data on an account change during booking', async () => {
    await mount();
    await answer(promos[0]!, json([{ code: 'OLD25' }]));
    await answer(history[0]!, json([]));
    expect(data.homePromoCode).toBe('OLD25');
    await move(OTHER_RIDER, false);
    await move(RIDER, false);
    expect(data.activePromos).toEqual([]);
    expect(data.lastRide).toBeUndefined();
    expect(data.homePromoCode).toBeNull();
  });
});

// The home stays mounted while the app is in the background or another tab is open: a ride completed
// meanwhile (or on another phone) makes the next booking not the first (TG-84).
describe('the home is read again when the rider comes back to it', () => {
  const COMPLETED = { id: 'ride-1', customer_id: RIDER, status: 'completed' };
  const back = {
    'the foreground': async () => { await app('background'); await app('active'); },
    'the tab': () => act(async () => { refocusScreens(); }),
  };

  async function confirmedFirstBooking() {
    await mount();
    await answer(promos[0]!, json([{ code: 'HOME10' }]));
    await answer(history[0]!, json([]));
    expect(data.homePromoCode).toBe('HOME10');
  }
  const reads = (n: number) => waitFor(() => {
    expect(promos).toHaveLength(n);
    expect(history).toHaveLength(n);
  });

  it.each(Object.entries(back))('%s: one read of each, and a ride completed meanwhile takes the code out', async (_, comeBack) => {
    await confirmedFirstBooking();
    await comeBack();
    await reads(2);
    // The old empty history no longer proves a first booking. The cards stay while the new ones arrive.
    expect(data.homePromoCode).toBeNull();
    expect(data.lastRide).toBeUndefined();
    expect(data.activePromos).toHaveLength(1);
    await answer(history[1]!, json([COMPLETED]));
    await answer(promos[1]!, json([{ code: 'HOME10' }]));
    expect(data.lastRide).toMatchObject({ id: 'ride-1' });
    expect(data.homePromoCode).toBeNull();
    expect(promos).toHaveLength(2);
    expect(history).toHaveLength(2);
  });

  it.each(Object.entries(back))('%s: still no rides, and the promotions of now', async (_, comeBack) => {
    await confirmedFirstBooking();
    await comeBack();
    await reads(2);
    await answer(history[1]!, json([]));
    await answer(promos[1]!, json([{ code: 'NEW20' }]));
    expect(data.homePromoCode).toBe('NEW20');
  });

  it.each(Object.entries(back))('%s: a read that failed confirms nothing', async (_, comeBack) => {
    await confirmedFirstBooking();
    await comeBack();
    await reads(2);
    await answer(history[1]!, json({ code: 'XX000', message: 'boom' }, { status: 400 }));
    expect(data.lastRide).toBeUndefined();
    expect(data.homePromoCode).toBeNull();
  });

  it('the last ride stays on screen while it is read again', async () => {
    await mount();
    await answer(history[0]!, json([COMPLETED]));
    await app('active');
    await reads(2);
    expect(data.lastRide).toMatchObject({ id: 'ride-1' });
  });

  it('an answer of before the background does not replace the new one', async () => {
    await mount();
    await app('active');
    await reads(2);
    await answer(history[1]!, json([COMPLETED]));
    await answer(history[0]!, json([]));
    await answer(promos[1]!, json([{ code: 'HOME10' }]));
    expect(data.lastRide).toMatchObject({ id: 'ride-1' });
    expect(data.homePromoCode).toBeNull();
  });

  it('while booking, nothing is read: the home code there does not change under the rider', async () => {
    await confirmedFirstBooking();
    await move(RIDER, false);
    await app('active');
    await act(async () => { refocusScreens(); });
    expect(promos).toHaveLength(1);
    expect(history).toHaveLength(1);
    expect(data.homePromoCode).toBe('HOME10');
  });

  it('only the background and other apps passing by: no read', async () => {
    await mount();
    await app('inactive');
    await app('background');
    expect(promos).toHaveLength(1);
    expect(history).toHaveLength(1);
  });
});
