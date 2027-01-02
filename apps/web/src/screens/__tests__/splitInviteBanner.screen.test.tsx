// ============================================================
// TG-84: the split invite banner, on the guest's web page (SplitInviteBanner,
// the web port of the app's SplitInviteCard).
//
// complete_ride_and_pay takes the promo off the fare before it splits it
// (00537), so a guest at 50 % of a 2,000 TRC ride with a 299 CUP discount
// pays 851, not 1,000. get_my_split_invites (00616) returns only the gross
// estimate, so the banner shows an amount only from a net estimate
// (inviteeShareTrc); without one it shows the share and says the amount is
// worked out when the ride ends.
//
// The banner and rideService are real; the backend is the fake one, over HTTP.
// ============================================================

import { beforeEach, describe, expect, it } from 'vitest';
import { getByText, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, emptyRestResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { SplitInviteBanner } from '@/components/SplitInviteBanner';

const GUEST_ID = '44444444-4444-4444-8444-444444444444';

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

async function openBanner(rows: Array<Record<string, unknown>>) {
  backend.onPath('/rest/v1/rpc/get_my_split_invites', () => json(rows));
  await renderScreen(SplitInviteBanner, { userId: GUEST_ID });
  await waitFor(() => getByText(tr('web:split.title')));
}

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
});

describe('web split invite banner: the guest amount (TG-84)', () => {
  it('with a net estimate, shows the amount the server charges: 851 of 2,000 with 299 off at 50 %', async () => {
    await openBanner([{ ...INVITE_ROW, estimated_fare_cup: 2000, discount_amount_cup: 299 }]);

    expect(screenText()).toContain('851 CUP');
    expect(screenText()).not.toContain('1,000');
  });

  it('with a discount that covers the whole fare, shows 0 CUP, not "worked out at the end" (review R2)', async () => {
    await openBanner([{ ...INVITE_ROW, estimated_fare_trc: 1000, estimated_fare_cup: 1000, discount_amount_cup: 1000 }]);

    const text = screenText();
    expect(text).toContain('0 CUP');
    expect(text).not.toContain(tr('rider:ride.split_invite_amount_at_end'));
  });

  it('with only the gross estimate (00616 today), shows no amount, only the share and when it is worked out', async () => {
    await openBanner([INVITE_ROW]);

    const text = screenText();
    expect(text).toMatch(/50\s?%/);
    expect(text).not.toContain('TRC');
    expect(text).not.toContain('CUP');
    expect(text).toContain(tr('rider:ride.split_invite_amount_at_end'));
  });
});
