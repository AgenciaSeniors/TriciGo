// Two taps before a button is drawn as busy: one tip, one cancel, one rating (TG-18).
import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { json } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { CancelRideDialog } from '@/app/track/[id]/CancelRideDialog';
import { RateDriverCard } from '@/components/RateDriverCard';
import { TipFlow } from '@/components/TipFlow';
import { DRIVER_USER_ID, RIDE_ID, RIDER_ID, serveRide, type TrackServer } from './trackServer';

const twice = async (button: HTMLElement) => { await act(async () => { button.click(); button.click(); }); await flush(); };
let server: TrackServer;
beforeEach(async () => { server = await serveRide({ status: 'searching', driver_id: null }); });

describe('one tap, one action', () => {
  it('a tip', async () => {
    server.backend.onPath('/rest/v1/rpc/add_tip', () => json({ success: true }));
    await renderScreen(TipFlow, { rideId: RIDE_ID, userId: RIDER_ID, fareCup: 1000 });
    await twice(queryAllButtons(/%/)[0]!);
    await waitFor(() => expect(screenText()).toContain(tr('ride.thanks_tip', { ns: 'web' })));
    expect(server.posts('/rest/v1/rpc/add_tip')).toHaveLength(1);
  });

  it('a cancel', async () => {
    let canceled = 0;
    server.backend.onPath('/rest/v1/rpc/cancel_ride', () => json({ success: true, status: 'canceled' }));
    await renderScreen(CancelRideDialog, {
      rideId: RIDE_ID, userId: RIDER_ID, status: 'searching', expected: { status: 'searching' }, onClose: () => undefined,
      onCanceled: () => { canceled += 1; }, onVersionChanged: () => undefined,
    } as never);
    await twice(getButton(tr('ride.cancel_search_confirm', { ns: 'rider' })));
    await waitFor(() => expect(canceled).toBeGreaterThan(0));
    expect(server.posts('/rest/v1/rpc/cancel_ride')).toHaveLength(1);
    expect(canceled).toBe(1);
  });

  it('a rating', async () => {
    server.backend.onPath('/rest/v1/reviews', (req) => json(req.method === 'POST' ? { id: '1' } : []));
    await renderScreen(RateDriverCard, { rideId: RIDE_ID, reviewerId: RIDER_ID, driverUserId: DRIVER_USER_ID, driverName: 'Carlos Pérez' });
    await waitFor(() => expect(document.querySelectorAll('.rate-driver button, .rate-driver input').length).toBeGreaterThan(4));
    const stars = document.querySelectorAll<HTMLElement>('.rate-driver input[type="radio"], .rate-driver [role="radio"], .rate-driver button[aria-label]');
    await act(async () => { stars[4]!.click(); });
    await twice(getButton(tr('ride.submit_review', { ns: 'rider' })));
    await waitFor(() => expect(screenText()).toContain(tr('ride.review_thanks', { ns: 'rider' })));
    expect(server.posts('/rest/v1/reviews')).toHaveLength(1);
  });
});
