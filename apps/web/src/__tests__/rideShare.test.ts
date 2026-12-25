// shareOrCopy and the "shared by the rider" mark of the web (TG-18, points 3 and 7).

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  contactsRetryDelayMs,
  createShareReadGuard,
  forgetRideShared,
  keepShareToken,
  rememberRideShared,
  shareOrCopy,
  wasRideSharedByRider,
  withoutShareToken,
} from '../lib/rideShare';

function named(name: string): Error {
  return Object.assign(new Error(name), { name });
}

describe('shareOrCopy', () => {
  const data = { title: 'TriciGo', text: 'Sigue el viaje: https://tricigo.com/track/share/abc' };

  it('uses the share sheet when there is one', async () => {
    const share = vi.fn(() => Promise.resolve());
    const writeText = vi.fn(() => Promise.resolve());
    await expect(shareOrCopy(data, { share, clipboard: { writeText } })).resolves.toBe('shared');
    expect(share).toHaveBeenCalledWith({ title: 'TriciGo', text: data.text });
    expect(writeText).not.toHaveBeenCalled();
  });

  it('copies the text when there is no share sheet', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    await expect(shareOrCopy(data, { clipboard: { writeText } })).resolves.toBe('copied');
    expect(writeText).toHaveBeenCalledWith(data.text);
  });

  it('copies when the browser cannot share this text', async () => {
    const share = vi.fn(() => Promise.resolve());
    const writeText = vi.fn(() => Promise.resolve());
    await expect(shareOrCopy(data, { share, canShare: () => false, clipboard: { writeText } })).resolves.toBe('copied');
    expect(share).not.toHaveBeenCalled();
  });

  it('copies when the browser refuses to open the sheet', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    const share = vi.fn(() => Promise.reject(named('NotAllowedError')));
    await expect(shareOrCopy(data, { share, clipboard: { writeText } })).resolves.toBe('copied');
  });

  it('copies nothing when the rider closes the sheet', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    const share = vi.fn(() => Promise.reject(named('AbortError')));
    await expect(shareOrCopy(data, { share, clipboard: { writeText } })).resolves.toBe('canceled');
    expect(writeText).not.toHaveBeenCalled();
  });

  it('copies only the requested link when checking share support throws', async () => {
    const share = vi.fn(async () => {});
    const writeText = vi.fn(async () => {});
    const copyText = 'https://tricigo.com/track/share/example';
    const nav = {
      share,
      canShare() { throw named('SecurityError'); },
      clipboard: { writeText },
    };
    await expect(shareOrCopy({ ...data, copyText }, nav)).resolves.toBe('copied');
    expect(share).not.toHaveBeenCalled();
    expect(writeText).toHaveBeenCalledExactlyOnceWith(copyText);
  });

  it('returns a failure when clipboard access itself is denied', async () => {
    const nav = {
      get clipboard(): never { throw named('SecurityError'); },
    };
    await expect(shareOrCopy(data, nav)).resolves.toBe('failed');
  });

  it('does not access the clipboard for an AbortError outside the local Error chain', async () => {
    const readClipboard = vi.fn();
    const nav = {
      share: async () => { throw { name: 'AbortError' }; },
      get clipboard() { return readClipboard(); },
    };
    await expect(shareOrCopy(data, nav)).resolves.toBe('canceled');
    expect(readClipboard).not.toHaveBeenCalled();
  });

  it('fails when it can neither share nor copy', async () => {
    await expect(shareOrCopy(data, {})).resolves.toBe('failed');
    await expect(shareOrCopy(data, { clipboard: { writeText: () => Promise.reject(new Error('denied')) } })).resolves.toBe('failed');
    await expect(shareOrCopy(data, undefined)).resolves.toBe('failed');
  });

  it('sends the text alone when there is no title', async () => {
    const share = vi.fn(() => Promise.resolve());
    await shareOrCopy({ text: 'x' }, { share });
    expect(share).toHaveBeenCalledWith({ text: 'x' });
  });
});

describe('the shared mark', () => {
  afterEach(() => localStorage.clear());

  it('is kept per ride under the key the app uses', () => {
    expect(wasRideSharedByRider('r1')).toBe(false);
    rememberRideShared('r1');
    expect(localStorage.getItem('tricigo_ride_shared:r1')).toBe('1');
    expect(wasRideSharedByRider('r1')).toBe(true);
    expect(wasRideSharedByRider('r2')).toBe(false);
    forgetRideShared('r1');
    expect(wasRideSharedByRider('r1')).toBe(false);
  });

  it('never throws when storage does', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    expect(() => rememberRideShared('r1')).not.toThrow();
    spy.mockRestore();
  });
});

describe('reads that started before "Dejar de compartir" (cross-review R1-01)', () => {
  it('marks a read stale once a revoke finished after it started, and only then', () => {
    const guard = createShareReadGuard();
    const before = guard.start();
    expect(before.startedBeforeRevoke()).toBe(false);
    guard.revoked();
    const after = guard.start();
    expect(before.startedBeforeRevoke()).toBe(true);
    expect(after.startedBeforeRevoke()).toBe(false);
    // Two cycles later the first read is still stale.
    guard.revoked();
    expect(before.startedBeforeRevoke()).toBe(true);
    expect(after.startedBeforeRevoke()).toBe(true);
  });

  it('keeps the link the screen holds, never the stale read\'s, and never another ride\'s', () => {
    const read: { id: string; status: string; share_token: string | null } = { id: 'r1', status: 'in_progress', share_token: 'old' };
    expect(keepShareToken({ id: 'r1', status: 'accepted', share_token: null }, read)).toEqual({ id: 'r1', status: 'in_progress', share_token: null });
    expect(keepShareToken({ id: 'r1', status: 'accepted', share_token: 'new' }, read).share_token).toBe('new');
    expect(keepShareToken({ id: 'r2', status: 'accepted', share_token: 'other' }, read).share_token).toBeNull();
    expect(keepShareToken(null, read).share_token).toBeNull();
  });

  it('drops the link the screen holds after a revoke', () => {
    const ride: { id: string; share_token: string | null } = { id: 'r1', share_token: 'abc' };
    expect(withoutShareToken(ride)).toEqual({ id: 'r1', share_token: null });
    expect(withoutShareToken(null)).toBeNull();
    const none = { id: 'r1', share_token: null };
    expect(withoutShareToken(none)).toBe(none);
  });
});

describe('asking for the trusted contacts again (cross-review R1-02)', () => {
  it('waits 3 s after the first failure, doubles, and never more than a minute', () => {
    expect([1, 2, 3, 4, 5, 6, 20].map(contactsRetryDelayMs)).toEqual([3_000, 6_000, 12_000, 24_000, 48_000, 60_000, 60_000]);
  });
});
