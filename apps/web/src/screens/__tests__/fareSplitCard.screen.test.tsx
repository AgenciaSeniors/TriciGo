// ============================================================
// TG-84: "Dividir tarifa" on the web ride page (track/[id]/FareSplitCard), the
// web port of the app's FareSplitSheet. Same problems the 2026-12-06 test
// found in the app:
// - The requester read "Tu parte ~850" and the guest only "50 %": the guest's
//   851 was nowhere. Each guest row now shows its amount, worked out like
//   complete_ride_and_pay does, on the fare the rider pays (promo taken off).
// - "Quitar" stayed with the trip under way, although withdraw_split_invite
//   (00620) refuses it once the trip starts, or once the part is paid.
// - The card stays on the page during the trip, and kept offering "Invitar",
//   which split_insert (00031) refuses once the trip starts.
//
// The card and rideService are real; the backend is the fake one, over HTTP.
// ============================================================

import { beforeEach, describe, expect, it } from 'vitest';
import {
  getByText,
  queryAllButtons,
  renderScreen,
  screenText,
  waitFor,
} from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { canInviteToSplit, riderExpectedFareCup, requesterShareFigure } from '@tricigo/utils';
import type { Ride, RideSplit } from '@tricigo/types';
import { FareSplitCard } from '@/app/track/[id]/FareSplitCard';

const REQUESTER_ID = '11111111-1111-4111-8111-111111111111';
const GUEST_ID = '44444444-4444-4444-8444-444444444444';
const RIDE_ID = '33333333-3333-4333-8333-333333333333';

const GUEST_SPLIT = {
  id: '55555555-5555-4555-8555-555555555555',
  ride_id: RIDE_ID,
  user_id: GUEST_ID,
  share_pct: 50,
  amount_trc: null,
  payment_status: 'pending',
  invited_by: REQUESTER_ID,
  accepted_at: '2026-12-06T21:05:00Z',
  paid_at: null,
  created_at: '2026-12-06T21:00:00Z',
};

/** The 2026-12-06 ride: 1,701 TRC, no promo. */
function ride(status: string, extra: Record<string, unknown> = {}) {
  return {
    id: RIDE_ID,
    status,
    payment_method: 'tricicoin',
    estimated_fare_trc: 1701,
    estimated_fare_cup: 1701,
    discount_amount_cup: 0,
    final_fare_trc: null,
    final_fare_cup: null,
    ...extra,
  } as Ride;
}

let backend: FakeSupabase;
let splits: Record<string, unknown>[];

async function openCard(r: ReturnType<typeof ride>) {
  await renderScreen(FareSplitCard, {
    rideId: r.id,
    rideStatus: r.status,
    userId: REQUESTER_ID,
    estimatedFareCup: riderExpectedFareCup(r),
    yourShare: requesterShareFigure(r, splits as unknown as RideSplit[]),
    canInvite: canInviteToSplit(r),
    splits: splits.map((split) => ({ ...split, user_name: 'QA Pasajero' })) as unknown as RideSplit[],
    reload: () => {},
  });
  await waitFor(() => getByText('QA Pasajero'));
}

beforeEach(() => {
  splits = [GUEST_SPLIT];
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/ride_splits', (req) => restRowsResponse(req, splits));
  backend.onPath('/rest/v1/rpc/get_public_display_names', () =>
    json([{ user_id: GUEST_ID, full_name: 'QA Pasajero', avatar_url: null }]),
  );
});

describe('web fare split card: the amounts (TG-84)', () => {
  it("shows the guest's amount separately from the status, as the server charges it", async () => {
    await openCard(ride('accepted'));

    expect(screenText()).toContain('Aceptado');
    expect(screenText()).toContain('~851 CUP');
    expect(screenText()).toContain('Tu parte estimada ~850 CUP');
  });

  it('works the parts out on the fare the rider pays, with the promo taken off', async () => {
    // 2,000 estimated, 299 promo: the server charges the split on 1,701.
    await openCard(ride('accepted', { estimated_fare_trc: 2000, estimated_fare_cup: 2000, discount_amount_cup: 299 }));

    expect(screenText()).toContain('~851 CUP');
    expect(screenText()).toContain('Tu parte estimada ~850 CUP');
  });
});

describe('web fare split card: "Quitar" and "Invitar" (TG-84)', () => {
  it.each(['in_progress', 'arrived_at_destination'])(
    'offers neither once the ride is %s: the server refuses both',
    async (status) => {
      await openCard(ride(status));

      expect(queryAllButtons('Quitar')).toHaveLength(0);
      expect(queryAllButtons('Invitar')).toHaveLength(0);
      // The parts stay on the card.
      expect(screenText()).toContain('~851 CUP');
    },
  );

  it('offers both before pickup', async () => {
    await openCard(ride('driver_en_route'));

    expect(queryAllButtons('Quitar')).toHaveLength(1);
    expect(queryAllButtons('Invitar')).toHaveLength(1);
  });

  it('does not offer "Quitar" for a part already paid', async () => {
    splits = [{ ...GUEST_SPLIT, payment_status: 'paid', paid_at: '2026-12-06T21:30:00Z' }];
    await openCard(ride('accepted'));

    expect(queryAllButtons('Quitar')).toHaveLength(0);
  });
});
