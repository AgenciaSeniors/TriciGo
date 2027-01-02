import { describe, it, expect, vi, beforeEach } from 'vitest';

const track = vi.fn();
vi.mock('@tricigo/api', () => ({ trackValidationEvent: (...a: unknown[]) => track(...a) }));

import {
  OFFER_RECEIVED_EVENT,
  OFFER_SHOWN_EVENT,
  offerReceivedProps,
  reportOfferReceived,
  reportOfferShown,
} from '../offerEvents';

const NOW = Date.parse('2026-11-28T12:00:00.000Z');

beforeEach(() => { track.mockReset(); });

describe('offerReceivedProps', () => {
  it('carries where the offer came from, the app state and the seconds left', () => {
    expect(offerReceivedProps(new Date(NOW + 42_500).toISOString(), 'realtime', 'background', NOW)).toEqual({
      source: 'realtime',
      app_state: 'background',
      seconds_left: 43,
    });
  });
  it('counts 30 s for an offer without an expiry', () => {
    expect(offerReceivedProps(undefined, 'poll', 'active', NOW).seconds_left).toBe(30);
  });
});

describe('report functions', () => {
  it('send the events with the ride id', () => {
    reportOfferReceived('r1', { source: 'poll', app_state: 'active', seconds_left: 50 });
    reportOfferShown('r1', { seconds_left: 49, distance_km: 2.3, net_earnings: 1700 });
    expect(track).toHaveBeenNthCalledWith(1, OFFER_RECEIVED_EVENT, { source: 'poll', app_state: 'active', seconds_left: 50 }, 'r1');
    expect(track).toHaveBeenNthCalledWith(2, OFFER_SHOWN_EVENT, { seconds_left: 49, distance_km: 2.3, net_earnings: 1700 }, 'r1');
  });
  it('never throw when sending fails', () => {
    track.mockImplementation(() => { throw new Error('offline'); });
    expect(() => reportOfferReceived('r1', { source: 'poll', app_state: 'active', seconds_left: 1 })).not.toThrow();
  });
});
