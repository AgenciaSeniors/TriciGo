import { describe, expect, it, vi } from 'vitest';
import { advance, getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { SplitInviteBanner } from '@/components/SplitInviteBanner';

describe('web invitee share', { timeout: 30_000 }, () => {
  it.each([false, true])('shows only a net estimate before the recorded debit (net data: %s)', async (hasNetEstimate) => {
    const rider = '11111111-1111-4111-8111-111111111111';
    const split = '44444444-4444-4444-8444-444444444444';
    const backend = installFakeSupabase();
    await backend.signIn({ id: rider });
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      let accepted = false;
      let paid = false;
      let pct = 50;
      backend.onPath('/rest/v1/rpc/get_my_split_invites', () => json(accepted ? [] : [{
        id: split, ride_id: '33333333-3333-4333-8333-333333333333', share_pct: 50,
        ride_status: 'accepted', pickup_address: 'Capitolio', estimated_fare_trc: 4569,
        ...(hasNetEstimate ? { estimated_fare_cup: 4569, discount_amount_cup: 0 } : {}),
      }]));
      backend.onPath('/rest/v1/ride_splits', (req) => {
        if (req.method === 'PATCH') accepted = true;
        return restRowsResponse(req, [{
          id: split, share_pct: pct, payment_status: paid ? 'paid' : 'pending', amount_trc: paid ? 1500 : null,
        }]);
      });
      await renderScreen(SplitInviteBanner, { userId: rider });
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
