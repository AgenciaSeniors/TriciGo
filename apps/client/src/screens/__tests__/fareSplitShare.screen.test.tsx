// ============================================================
// TG-109: "Tu parte" in the invite sheet counts only the invites the server
// charges (accepted), as the ride screen does: a pending invite is paid by the
// requester if nobody accepts it before the ride ends (00616).
// ============================================================

import { beforeEach, describe, expect, it } from 'vitest';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { formatCUP } from '@tricigo/utils';
import { FareSplitSheet } from '@/components/FareSplitSheet';
import { useRideStore } from '@/stores/ride.store';

const RIDE_ID = '33333333-3333-4333-8333-333333333333';
const R = { ns: 'rider' };

const split = (id: string, accepted: boolean) => ({
  id, ride_id: RIDE_ID, user_id: id, invited_by: '11111111-1111-4111-8111-111111111111', share_pct: 33.33,
  amount_trc: null, payment_status: 'pending', accepted_at: accepted ? '2026-12-10T12:00:00Z' : null,
  created_at: '2026-12-10T11:00:00Z',
});

let rows: ReturnType<typeof split>[] = [];

beforeEach(() => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/ride_splits', (req) => restRowsResponse(req, rows));
  backend.onPath('/rest/v1/rpc/get_public_display_names', () => json([]));
});

const shareRow = () => {
  // Master's label and CUP format (TG-84).
  const label = tr('ride.split_estimated_share', R);
  const text = screenText();
  const at = text.indexOf(label);
  return at < 0 ? '' : text.slice(at, at + label.length + 20);
};

describe('the invite sheet says what the requester will pay', () => {
  it('one accepted and one pending: only the accepted part comes off, and it says why', async () => {
    rows = [
      split('a0000000-0000-4000-8000-00000000000a', true),
      split('b0000000-0000-4000-8000-00000000000b', false),
    ];
    useRideStore.setState({ activeRide: { id: RIDE_ID } as never, splits: rows as never });
    await renderScreen(() => <FareSplitSheet visible onClose={() => {}} rideId={RIDE_ID} estimatedFareTrc={3000} />);
    await waitFor(() => expect(screenText()).toContain(tr('ride.split_pending_note', R)));
    expect(shareRow()).toContain(formatCUP(2000));
  });

  it('everyone accepted: no note', async () => {
    rows = [split('a0000000-0000-4000-8000-00000000000a', true)];
    useRideStore.setState({ activeRide: { id: RIDE_ID } as never, splits: rows as never });
    await renderScreen(() => <FareSplitSheet visible onClose={() => {}} rideId={RIDE_ID} estimatedFareTrc={3000} />);
    await waitFor(() => expect(shareRow()).toContain(formatCUP(2000)));
    expect(screenText()).not.toContain(tr('ride.split_pending_note', R));
  });
});
