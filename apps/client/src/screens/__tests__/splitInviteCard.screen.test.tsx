// ============================================================
// TG-84: the split invite card, on the guest's phone (SplitInviteCard).
//
// complete_ride_and_pay takes the promo off the fare before it splits it
// (00537), so a guest at 50 % of a 2,000 TRC ride with a 299 CUP discount
// pays ROUND(1701 × 50 / 100) = 851, not 1,000. get_my_split_invites (00616)
// returns only the gross estimate, so the card cannot work that out today:
// - with a net estimate in the invite, the card shows the guest's amount,
//   rounded like the server (riderExpectedFareTrc + splitAmountTrc);
// - without one, it shows the share and says the amount is worked out when
//   the ride ends. It never shows an amount the server does not back.
//
// The card, rideService and the auth store are real; the backend is the fake
// one, over HTTP.
// ============================================================

import { beforeEach, describe, expect, it } from 'vitest';
import { getByText, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { SplitInviteCard } from '@/components/SplitInviteCard';

const GUEST = {
  id: '44444444-4444-4444-8444-444444444444',
  phone: '+5350000002',
  full_name: 'QA Pasajero',
  role: 'customer',
  is_active: true,
} as const;

const INVITE_ROW = {
  id: '55555555-5555-4555-8555-555555555555',
  ride_id: '33333333-3333-4333-8333-333333333333',
  share_pct: 50,
  invited_by: '11111111-1111-4111-8111-111111111111',
  inviter_name: 'QA Registro Pasajero',
  created_at: '2026-12-06T21:00:00Z',
  ride_status: 'accepted',
  pickup_address: 'Capitolio, La Habana',
  dropoff_address: 'Hotel Nacional, La Habana',
  estimated_fare_trc: 2000,
};

let backend: FakeSupabase;

function invitesAre(rows: Array<Record<string, unknown>>) {
  backend.onPath('/rest/v1/rpc/get_my_split_invites', () => json(rows));
}

async function openCard() {
  await renderScreen(SplitInviteCard, {});
  await waitFor(() => getByText(tr('rider:ride.split_invite_title')));
}

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  useAuthStore.getState().setUser(GUEST as never);
  await backend.signIn(GUEST);
});

describe('split invite card: the guest amount (TG-84)', () => {
  it('with a net estimate, shows the amount the server charges: 851 of 2,000 with 299 off at 50 %', async () => {
    invitesAre([{ ...INVITE_ROW, estimated_fare_cup: 2000, discount_amount_cup: 299 }]);
    await openCard();

    // ROUND((2000 − 299) × 50 / 100) = ROUND(850.5) = 851.
    expect(screenText()).toContain('851 CUP');
    expect(screenText()).not.toContain('1,000');
  });

  it('with no discount in the net estimate, the amount is half the fare', async () => {
    invitesAre([{ ...INVITE_ROW, estimated_fare_cup: 2000, discount_amount_cup: 0 }]);
    await openCard();

    expect(screenText()).toContain('1,000 CUP');
  });

  it('with only the gross estimate (00616 today), shows no amount, only the share and when it is worked out', async () => {
    invitesAre([INVITE_ROW]);
    await openCard();

    const text = screenText();
    expect(text).toMatch(/50\s?%/);
    expect(text).not.toContain('TRC');
    expect(text).not.toContain('CUP');
    expect(text).toContain(tr('rider:ride.split_invite_amount_at_end'));
  });
});
