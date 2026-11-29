import { describe, it, expect, vi } from 'vitest';
import { rejectOfferInBackground } from '../rejectOffer';

function deps(reject: (rideId: string) => Promise<unknown>) {
  const order: string[] = [];
  return {
    order,
    dismiss: vi.fn((id: string) => { order.push(`dismiss:${id}`); }),
    reject: vi.fn((id: string) => { order.push(`reject:${id}`); return reject(id); }),
    onError: vi.fn(),
  };
}

describe('rejectOfferInBackground', () => {
  it('closes the card first, then tells the server', () => {
    const d = deps(() => Promise.resolve({ status: 'rejected' }));
    rejectOfferInBackground('r1', d);
    expect(d.order).toEqual(['dismiss:r1', 'reject:r1']);
    expect(d.onError).not.toHaveBeenCalled();
  });

  it('does not wait for the server: the card is closed while the call is still pending', () => {
    let settle: (v: unknown) => void = () => {};
    const d = deps(() => new Promise((resolve) => { settle = resolve; }));
    rejectOfferInBackground('r1', d);
    expect(d.dismiss).toHaveBeenCalledWith('r1');
    settle({ status: 'rejected' });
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
    expect(d.order).toEqual(['dismiss:r1', 'reject:r1']);
    expect(d.onError).toHaveBeenCalledWith('r1', boom);
  });

  it('an answer of unavailable (migration not applied) is not an error', async () => {
    const d = deps(() => Promise.resolve({ status: 'unavailable', nextRound: null }));
    rejectOfferInBackground('r1', d);
    await Promise.resolve();
    expect(d.onError).not.toHaveBeenCalled();
  });
});
