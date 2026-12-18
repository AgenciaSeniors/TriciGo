import { act, useState } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { renderScreen, waitFor } from '@tricigo/screen-test/dom';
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

beforeEach(() => {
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
