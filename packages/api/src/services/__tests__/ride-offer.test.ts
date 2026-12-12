import { describe, it, expect, vi, beforeEach } from 'vitest';

const rpc = vi.fn();
vi.mock('../../client', () => ({
  getSupabaseClient: () => ({ rpc: (...a: unknown[]) => rpc(...a) }),
}));

import { rideOfferService } from '../ride-offer.service';

beforeEach(() => { rpc.mockReset(); });

const SEEN = '2026-11-29T03:34:58.743363+00:00';

describe('rideOfferService.reject', () => {
  it('calls reject_ride_offer with the ride id and the expiry the card showed', async () => {
    rpc.mockResolvedValue({ data: { status: 'rejected', offer_status: 'pending' }, error: null });
    await expect(rideOfferService.reject('r1', SEEN)).resolves.toBe('rejected');
    expect(rpc).toHaveBeenCalledWith('reject_ride_offer', { p_ride_id: 'r1', p_offer_expires_at: SEEN });
  });

  it('sends a null expiry when the card had none', async () => {
    rpc.mockResolvedValue({ data: { status: 'rejected', offer_status: 'pending' }, error: null });
    await rideOfferService.reject('r1', null);
    expect(rpc).toHaveBeenCalledWith('reject_ride_offer', { p_ride_id: 'r1', p_offer_expires_at: null });
  });

  it('passes through the answers that change nothing (a second tap, a re-armed offer, an accepted one)', async () => {
    rpc.mockResolvedValueOnce({ data: { status: 'already_rejected', offer_status: 'rejected' }, error: null });
    await expect(rideOfferService.reject('r1', SEEN)).resolves.toBe('already_rejected');
    rpc.mockResolvedValueOnce({ data: { status: 'offer_changed', offer_status: 'pending' }, error: null });
    await expect(rideOfferService.reject('r1', SEEN)).resolves.toBe('offer_changed');
    rpc.mockResolvedValueOnce({ data: { status: 'not_open', offer_status: 'superseded' }, error: null });
    await expect(rideOfferService.reject('r1', SEEN)).resolves.toBe('not_open');
  });

  it('resolves to unavailable before the migration is applied', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.reject_ride_offer' } });
    await expect(rideOfferService.reject('r1', SEEN)).resolves.toBe('unavailable');
  });

  it('throws any other error', async () => {
    const boom = { code: '57014', message: 'canceling statement due to statement timeout' };
    rpc.mockResolvedValue({ data: null, error: boom });
    await expect(rideOfferService.reject('r1', SEEN)).rejects.toBe(boom);
  });

  it('throws when the answer carries no status', async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    await expect(rideOfferService.reject('r1', SEEN)).rejects.toThrow(/no status/);
  });
});
