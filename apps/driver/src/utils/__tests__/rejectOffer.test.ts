import { describe, it, expect, vi } from 'vitest';
import { rejectOfferInBackground } from '../rejectOffer';

const SEEN = '2026-11-29T03:34:58.743363+00:00';

function deps(reject: (rideId: string, seen: string | null) => Promise<unknown>, seen: () => string | null = () => SEEN) {
  const order: string[] = [];
  return {
    order,
    seenExpiryOf: vi.fn((id: string) => { order.push(`seen:${id}`); return seen(); }),
    dismiss: vi.fn((id: string) => { order.push(`dismiss:${id}`); }),
    reject: vi.fn((id: string, s: string | null) => { order.push(`reject:${id}:${s}`); return reject(id, s); }),
    onError: vi.fn(),
  };
}

describe('rejectOfferInBackground', () => {
  it('reads the card expiry, closes the card, then tells the server with that expiry', () => {
    const d = deps(() => Promise.resolve('rejected'));
    rejectOfferInBackground('r1', d);
    expect(d.order).toEqual(['seen:r1', 'dismiss:r1', `reject:r1:${SEEN}`]);
    expect(d.onError).not.toHaveBeenCalled();
  });

  it('sends null when the card has no expiry', () => {
    const d = deps(() => Promise.resolve('rejected'), () => null);
    rejectOfferInBackground('r1', d);
    expect(d.reject).toHaveBeenCalledWith('r1', null);
  });

  it('does not wait for the server: the card is closed while the call is still pending', () => {
    let settle: (v: unknown) => void = () => {};
    const d = deps(() => new Promise((resolve) => { settle = resolve; }));
    rejectOfferInBackground('r1', d);
    expect(d.dismiss).toHaveBeenCalledWith('r1');
    settle('rejected');
  });

  it('reports a failed call and does not throw', async () => {
    const boom = new Error('Network request failed');
    const d = deps(() => Promise.reject(boom));
    expect(() => rejectOfferInBackground('r1', d)).not.toThrow();
    await Promise.resolve();
    await Promise.resolve();
    expect(d.dismiss).toHaveBeenCalledWith('r1');
    expect(d.onError).toHaveBeenCalledWith('r1', boom);
  });

  it('reports a call that throws before returning a promise, with the card already closed', () => {
    const boom = new Error('no client');
    const d = deps(() => { throw boom; });
    expect(() => rejectOfferInBackground('r1', d)).not.toThrow();
    expect(d.order).toEqual(['seen:r1', 'dismiss:r1', `reject:r1:${SEEN}`]);
    expect(d.onError).toHaveBeenCalledWith('r1', boom);
  });

  it('still closes the card and refuses when reading the expiry fails', () => {
    const boom = new Error('store gone');
    const d = deps(() => Promise.resolve('rejected'), () => { throw boom; });
    expect(() => rejectOfferInBackground('r1', d)).not.toThrow();
    expect(d.dismiss).toHaveBeenCalledWith('r1');
    expect(d.reject).toHaveBeenCalledWith('r1', null);
    expect(d.onError).toHaveBeenCalledWith('r1', boom);
  });

  it('answers that change nothing (unavailable, offer_changed) are not errors', async () => {
    for (const answer of ['unavailable', 'offer_changed']) {
      const d = deps(() => Promise.resolve(answer));
      rejectOfferInBackground('r1', d);
      await Promise.resolve();
      expect(d.onError).not.toHaveBeenCalled();
    }
  });
});
