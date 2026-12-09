// shareOrCopy and the "shared by the rider" mark of the web (TG-18, points 3 and 7).

import { afterEach, describe, expect, it, vi } from 'vitest';
import { forgetRideShared, rememberRideShared, shareOrCopy, wasRideSharedByRider } from '../lib/rideShare';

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
