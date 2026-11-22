import { describe, expect, it, vi } from 'vitest';
import { isTripShared, shareRideLink, sharedByRiderKey } from '../sharedTrip';

// QA R2-06: "Viaje compartido · Dejar de compartir" with nothing shared.
describe('isTripShared', () => {
  it('the link the server creates on accept alone is not "shared"', () => {
    expect(isTripShared({ shareToken: 'abc', sharedByRider: false, autoShareContacts: 0 })).toBe(false);
  });

  it('shared when the rider shared the link', () => {
    expect(isTripShared({ shareToken: 'abc', sharedByRider: true, autoShareContacts: 0 })).toBe(true);
  });

  it('shared when trusted contacts get the link automatically', () => {
    expect(isTripShared({ shareToken: 'abc', sharedByRider: false, autoShareContacts: 2 })).toBe(true);
  });

  it('never without a link (revoked)', () => {
    expect(isTripShared({ shareToken: null, sharedByRider: true, autoShareContacts: 2 })).toBe(false);
  });

  it('one storage key per ride', () => {
    expect(sharedByRiderKey('r1')).not.toBe(sharedByRiderKey('r2'));
  });
});

// Cross-review fix-qa-round6-v2 R1-01: the delivery "link + code" share sent the
// link without marking the ride, so "Dejar de compartir" disappeared.
describe('shareRideLink', () => {
  function deps(action: string, remember: () => Promise<unknown> = () => Promise.resolve()) {
    return {
      share: vi.fn(() => Promise.resolve({ action })),
      sharedAction: 'sharedAction',
      remember: vi.fn(remember),
      markShared: vi.fn(),
    };
  }

  it('a confirmed share marks the ride and remembers it under its key', async () => {
    const d = deps('sharedAction');
    await expect(shareRideLink('ride-1', { message: 'link + code' }, d)).resolves.toBe(true);
    expect(d.share).toHaveBeenCalledWith({ message: 'link + code' });
    expect(d.markShared).toHaveBeenCalledTimes(1);
    expect(d.remember).toHaveBeenCalledWith(sharedByRiderKey('ride-1'));
    expect(isTripShared({ shareToken: 'abc', sharedByRider: d.markShared.mock.calls.length > 0, autoShareContacts: 0 })).toBe(true);
  });

  it('stores the mark before showing it, so a read that starts after the mark sees it', async () => {
    const order: string[] = [];
    let release!: () => void;
    const d = {
      ...deps('sharedAction'),
      remember: vi.fn(() => new Promise<void>((resolve) => { order.push('remember'); release = () => { order.push('stored'); resolve(); }; })),
      markShared: vi.fn(() => { order.push('markShared'); }),
    };
    const done = shareRideLink('ride-1', { message: 'x' }, d);
    await Promise.resolve();
    await Promise.resolve();
    expect(d.markShared).not.toHaveBeenCalled();
    release();
    await done;
    expect(order).toEqual(['remember', 'stored', 'markShared']);
  });

  it('a dismissed sheet changes nothing', async () => {
    const d = deps('dismissedAction');
    await expect(shareRideLink('ride-1', { message: 'x' }, d)).resolves.toBe(false);
    expect(d.markShared).not.toHaveBeenCalled();
    expect(d.remember).not.toHaveBeenCalled();
  });

  it('a storage failure still shows the ride as shared', async () => {
    const d = deps('sharedAction', () => Promise.reject(new Error('disk full')));
    await expect(shareRideLink('ride-1', { message: 'x' }, d)).resolves.toBe(true);
    expect(d.markShared).toHaveBeenCalledTimes(1);
  });

  it('a share that throws reaches the caller and marks nothing', async () => {
    const d = { ...deps('sharedAction'), share: vi.fn(() => Promise.reject(new Error('User did not share'))) };
    await expect(shareRideLink('ride-1', { message: 'x' }, d)).rejects.toThrow('User did not share');
    expect(d.markShared).not.toHaveBeenCalled();
  });
});
