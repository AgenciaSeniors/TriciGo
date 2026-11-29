import { describe, it, expect, vi, beforeEach } from 'vitest';

const rpc = vi.fn();
vi.mock('../../client', () => ({
  getSupabaseClient: () => ({ rpc: (...a: unknown[]) => rpc(...a) }),
}));

import { rideOfferService } from '../ride-offer.service';

beforeEach(() => { rpc.mockReset(); });

describe('rideOfferService.reject', () => {
  it('calls reject_ride_offer with the ride id and maps the answer', async () => {
    rpc.mockResolvedValue({
      data: { status: 'rejected', offer_status: 'pending', next_round: 'offered', offers_created: 1 },
      error: null,
    });
    await expect(rideOfferService.reject('r1')).resolves.toEqual({ status: 'rejected', nextRound: 'offered' });
    expect(rpc).toHaveBeenCalledWith('reject_ride_offer', { p_ride_id: 'r1' });
  });

  it('passes through the answers that change nothing (a second tap, an accepted offer)', async () => {
    rpc.mockResolvedValueOnce({ data: { status: 'already_rejected', next_round: 'not_needed' }, error: null });
    await expect(rideOfferService.reject('r1')).resolves.toEqual({ status: 'already_rejected', nextRound: 'not_needed' });
    rpc.mockResolvedValueOnce({ data: { status: 'not_open', offer_status: 'superseded', next_round: 'not_needed' }, error: null });
    await expect(rideOfferService.reject('r1')).resolves.toEqual({ status: 'not_open', nextRound: 'not_needed' });
  });

  it('resolves to unavailable before the migration is applied', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.reject_ride_offer' } });
    await expect(rideOfferService.reject('r1')).resolves.toEqual({ status: 'unavailable', nextRound: null });
  });

  it('throws any other error', async () => {
    const boom = { code: '57014', message: 'canceling statement due to statement timeout' };
    rpc.mockResolvedValue({ data: null, error: boom });
    await expect(rideOfferService.reject('r1')).rejects.toBe(boom);
  });

  it('throws when the answer carries no status', async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    await expect(rideOfferService.reject('r1')).rejects.toThrow(/no status/);
  });
});
