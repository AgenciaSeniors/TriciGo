import { beforeEach, describe, expect, it, vi } from 'vitest';
import { advance, getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { FareSplitSheet } from '@/components/FareSplitSheet';
import { SplitInviteCard } from '@/components/SplitInviteCard';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import type { Ride } from '@tricigo/types';

const RIDER = '11111111-1111-4111-8111-111111111111';
const RIDE = '33333333-3333-4333-8333-333333333333';
const SPLIT = '44444444-4444-4444-8444-444444444444';
const INVITER = '55555555-5555-4555-8555-555555555555';
const INVITE = {
  id: SPLIT, ride_id: RIDE, share_pct: 50, invited_by: INVITER, inviter_name: 'Pasajera de prueba',
  ride_status: 'accepted', pickup_address: 'Capitolio', estimated_fare_trc: 4569,
};

let backend: FakeSupabase;
beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  useAuthStore.getState().setUser({ id: RIDER } as never);
  useRideStore.getState().resetAll();
  await backend.signIn({ id: RIDER });
});

describe('fare split screens', { timeout: 30_000 }, () => {
  it('explains the invitation before sending it and shows the share in CUP', async () => {
    useRideStore.getState().setActiveRide({ id: RIDE, status: 'accepted', is_split: true } as Ride);
    backend.onPath('/rest/v1/ride_splits', (req) => restRowsResponse(req, [{
      id: SPLIT, ride_id: RIDE, user_id: INVITER, share_pct: 50, accepted_at: null,
    }]));
    await renderScreen(() => <FareSplitSheet visible rideId={RIDE} estimatedFareTrc={4569} onClose={() => {}} />);
    // TG-109: a pending invite stays the requester's until it is accepted (00616), so "Tu parte
    // estimada" is the whole fare and the note says why; the invitee's row shows their ~2,285.
    await waitFor(() => expect(screenText()).toContain('Tu parte estimada~4,569 CUP'));
    expect(screenText()).toContain('Lo que no se acepte antes de que termine el viaje lo pagas tú.');
    expect(screenText()).toContain('La tarifa se divide en partes iguales.');
    expect(screenText()).toContain('La otra persona tiene que aceptar la invitación.');
    expect(screenText()).toContain('Cada persona paga su parte con su TriciCoin.');
    expect(screenText()).toContain('Pendiente');
    expect(screenText()).toContain('2,285 CUP');
    expect(screenText()).not.toContain('50%');
  });

  it.each([false, true])('shows only a net estimate before the recorded debit (net data: %s)', async (hasNetEstimate) => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      let accepted = false;
      let paid = false;
      let pct = 50;
      backend.onPath('/rest/v1/rpc/get_my_split_invites', () => json(accepted ? [] : [{
        ...INVITE, ...(hasNetEstimate ? { estimated_fare_cup: 4569, discount_amount_cup: 0 } : {}),
      }]));
      backend.onPath('/rest/v1/ride_splits', (req) => {
        if (req.method === 'PATCH') accepted = true;
        return restRowsResponse(req, [{
          id: SPLIT, share_pct: pct, payment_status: paid ? 'paid' : 'pending', amount_trc: paid ? 1500 : null,
        }]);
      });
      await renderScreen(SplitInviteCard);
      await waitFor(() => expect(screenText()).toContain(
        hasNetEstimate ? '2,285 CUP' : 'El monto final se calcula al terminar el viaje.',
      ));
      // With a net amount the CUP figure says the share; without one, the percentage does.
      if (hasNetEstimate) expect(screenText()).not.toContain('50%');
      else {
        expect(screenText()).toContain('50%');
        expect(screenText()).not.toContain('2,285 CUP');
      }
      await press(getButton('Aceptar'));
      await waitFor(() => expect(screenText()).toContain('Aceptaste dividir la tarifa'));
      if (hasNetEstimate) {
        expect(screenText()).toContain('Tu parte estimada: 2,285 CUP');
      } else {
        expect(screenText()).toContain('50%');
        expect(screenText()).toContain('El monto final se calcula al terminar el viaje.');
        expect(screenText()).not.toContain('2,285 CUP');
      }
      // Another guest lowers this one to an equal part (00613): the card follows
      // the share the server holds now, not the one accepted (review R1).
      pct = 33.33;
      await advance(20_000);
      if (hasNetEstimate) {
        expect(screenText()).toContain('Tu parte estimada: 1,523 CUP');
        expect(screenText()).not.toContain('2,285 CUP');
      } else {
        expect(screenText()).toContain('33.33%');
        expect(screenText()).not.toContain('50%');
      }
      paid = true;
      await advance(20_000);
      expect(screenText()).toContain('Cobrado en TriciCoin: 1,500 CUP');
      expect(screenText()).not.toContain('2,285 CUP');
    } finally {
      vi.useRealTimers();
    }
  });
});
