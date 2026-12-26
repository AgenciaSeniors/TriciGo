// ============================================================
// TG-109: "Tu parte" on the web's fare-split card counts only the invites the
// server charges (accepted), as the app's ride screen does. A pending invite is
// paid by the requester if nobody accepts it before the ride ends (00616).
// ============================================================

import { beforeEach, describe, expect, it } from 'vitest';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { formatCUP, requesterShareFigure } from '@tricigo/utils';
import { FareSplitCard } from '@/app/track/[id]/FareSplitCard';
import { useRideSplitRows } from '@tricigo/api/hooks/useRideSplitRows';

const RIDE_ID = '33333333-3333-4333-8333-333333333333';
const USER_ID = '11111111-1111-4111-8111-111111111111';

const split = (id: string, accepted: boolean) => ({
  id, ride_id: RIDE_ID, user_id: id, invited_by: USER_ID, share_pct: 33.33, amount_trc: null,
  payment_status: 'pending', accepted_at: accepted ? '2026-12-10T12:00:00Z' : null,
  created_at: '2026-12-10T11:00:00Z',
});

let rows: ReturnType<typeof split>[] = [];

/** The card as the ride page feeds it: the one split list, master's useRideSplitRows. */
function Card() {
  const { rows: splits, reload } = useRideSplitRows(RIDE_ID, 'accepted', 20_000);
  return (
    <FareSplitCard
      rideId={RIDE_ID}
      rideStatus="in_progress"
      userId={USER_ID}
      estimatedFareCup={3000}
      yourShare={requesterShareFigure({ estimated_fare_cup: 3000 }, splits ?? null)}
      canInvite
      splits={splits ?? []}
      reload={reload}
    />
  );
}

beforeEach(() => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/ride_splits', (req) => restRowsResponse(req, rows));
  backend.onPath('/rest/v1/rpc/get_public_display_names', () => json([]));
});

describe('the web split card says what the requester will pay', () => {
  it('one accepted and one pending: only the accepted part comes off, and it says why', async () => {
    rows = [
      split('a0000000-0000-4000-8000-00000000000a', true),
      split('b0000000-0000-4000-8000-00000000000b', false),
    ];
    await renderScreen(Card);
    // 3000 − ROUND(3000 × 33.33 %) = 3000 − 1000.
    await waitFor(() => expect(screenText()).toContain(`${tr('ride.split_estimated_share', { ns: 'rider' })} ~${formatCUP(2000)}`));
    expect(screenText()).toContain(tr('ride.split_pending_note', { ns: 'rider' }));
  });

  it('everyone accepted: no note', async () => {
    rows = [split('a0000000-0000-4000-8000-00000000000a', true)];
    await renderScreen(Card);
    await waitFor(() => expect(screenText()).toContain(`${tr('ride.split_estimated_share', { ns: 'rider' })} ~${formatCUP(2000)}`));
    expect(screenText()).not.toContain(tr('ride.split_pending_note', { ns: 'rider' }));
  });
});
