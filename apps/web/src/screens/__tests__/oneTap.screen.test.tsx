// Two taps before a button is drawn as busy: one tip, one cancel, one rating (TG-18).
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, isDisabled, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { CancelRideDialog } from '@/app/track/[id]/CancelRideDialog';
import { FareRaiseCard } from '@/app/track/[id]/FareRaiseCard';
import { RateDriverCard } from '@/components/RateDriverCard';
import { TipFlow } from '@/components/TipFlow';
import { DRIVER_USER_ID, RIDE_ID, RIDER_ID, serveRide, type TrackServer } from './trackServer';

const twice = async (button: HTMLElement) => { await act(async () => { button.click(); button.click(); }); await flush(); };
let server: TrackServer;
beforeEach(async () => { server = await serveRide({ status: 'searching', driver_id: null }); });
afterEach(() => { vi.restoreAllMocks(); });

describe('one tap, one action', () => {
  it('a tip', async () => {
    server.backend.onPath('/rest/v1/rpc/add_tip', () => json({ success: true }));
    await renderScreen(TipFlow, { rideId: RIDE_ID, userId: RIDER_ID, fareCup: 1000 });
    await twice(queryAllButtons(/%/)[0]!);
    await waitFor(() => expect(screenText()).toContain(tr('ride.thanks_tip', { ns: 'web' })));
    expect(server.posts('/rest/v1/rpc/add_tip')).toHaveLength(1);
  });

  describe('a tip whose answer is lost', () => {
    const lost = () => { throw new TypeError('Failed to fetch'); };
    beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => undefined); });
    const sendIt = async () => {
      await renderScreen(TipFlow, { rideId: RIDE_ID, userId: RIDER_ID, fareCup: 1000 });
      await press(queryAllButtons(/%/)[0]!);
    };

    it('is the tip of the ride when it did go out: it is not offered again', async () => {
      server.backend.onPath('/rest/v1/rpc/add_tip', () => { server.ride = { ...server.ride, tip_amount: 100 }; return lost(); });
      await sendIt();
      await waitFor(() => expect(screenText()).toContain(tr('ride.thanks_tip', { ns: 'web' })));
      expect(server.posts('/rest/v1/rpc/add_tip')).toHaveLength(1);
    });

    it('can be sent again when the ride has none', async () => {
      server.ride = { ...server.ride, tip_amount: 0 };
      server.backend.onPath('/rest/v1/rpc/add_tip', lost);
      await sendIt();
      await waitFor(() => expect(screenText()).toContain(tr('ride.tip_failed', { ns: 'web' })));
      expect(isDisabled(queryAllButtons(/%/)[0]!)).toBe(false);
    });

    it('is only checked while nobody knows', async () => {
      server.backend.onPath('/rest/v1/rpc/add_tip', () => { server.ride = { ...server.ride, tip_amount: 100 }; return lost(); });
      let online = false;
      server.backend.onPath('/rest/v1/rides', (req) => (online ? restRowsResponse(req, [server.ride]) : lost()));
      await sendIt();
      await waitFor(() => expect(screenText()).toContain(tr('ride.tip_unknown', { ns: 'web' })));
      expect(queryAllButtons(/%/)).toHaveLength(0);
      online = true;
      await press(getButton(tr('ride.tip_check', { ns: 'web' })));
      await waitFor(() => expect(screenText()).toContain(tr('ride.thanks_tip', { ns: 'web' })));
      expect(server.posts('/rest/v1/rpc/add_tip')).toHaveLength(1);
    });
  });

  it('a raise of the fare', async () => {
    server.backend.onPath('/rest/v1/platform_config', (req) => restRowsResponse(req, [
      { key: 'fare_raise_enabled', value: true }, { key: 'fare_raise_after_s', value: 45 }, { key: 'fare_raise_steps_pct', value: [10, 20, 30] },
      { key: 'fare_raise_max_pct', value: 50 }, { key: 'fare_raise_min_interval_s', value: 30 },
    ]));
    server.backend.onPath('/rest/v1/rpc/raise_ride_fare', () => json({ success: true, fare_cup: 1375, raise_pct: 10 }));
    const ride = { ...server.ride, created_at: new Date(Date.now() - 120_000).toISOString() };
    await renderScreen(FareRaiseCard, { ride, onRaised: () => undefined } as never);
    await twice(await waitFor(() => queryAllButtons(/10/)[0]!.closest('button')!));
    await waitFor(() => expect(server.posts('/rest/v1/rpc/raise_ride_fare').length).toBeGreaterThan(0));
    expect(server.posts('/rest/v1/rpc/raise_ride_fare')).toHaveLength(1);
    expect(server.posts('/rest/v1/rpc/raise_ride_fare')[0]).toMatchObject({ p_expected_fare_cup: 1250 });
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
