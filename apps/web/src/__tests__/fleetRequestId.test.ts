// ============================================================
// The id of a request for a fleet (TG-18, F03 of the cross-review of PR #2229).
// The server gives the same company back for the same id, so what it must
// never do is change by itself: after a reload, in another tab or in a browser
// that keeps nothing.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ANA = '00000000-0000-4000-8000-000000000001';
const BETO = '00000000-0000-4000-8000-000000000002';

/** The module as another load of the site has it: nothing in memory. */
async function load() {
  vi.resetModules();
  return (await import('@/components/fleet/requestId')).fleetRequestId;
}

beforeEach(() => window.localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('fleetRequestId', () => {
  it('is the same after a reload, until the next request asks for another', async () => {
    const id = (await load())(ANA).current();
    expect((await load())(ANA).current()).toBe(id);
    const next = (await load())(ANA).renew();
    expect(next).not.toBe(id);
    expect((await load())(ANA).current()).toBe(next);
  });

  it('is of one account', async () => {
    const fleetRequestId = await load();
    expect(fleetRequestId(BETO).current()).not.toBe(fleetRequestId(ANA).current());
  });

  it('is still one while the site is open in a browser that keeps nothing', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    const fleetRequestId = await load();
    const id = fleetRequestId(ANA).current();
    expect(fleetRequestId(ANA).current()).toBe(id);
    const next = fleetRequestId(ANA).renew();
    expect(fleetRequestId(ANA).current()).toBe(next);
  });

  it('a new id that the browser could not keep is not undone by the one before', async () => {
    const fleetRequestId = await load();
    const before = fleetRequestId(ANA).current();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    const next = fleetRequestId(ANA).renew();
    expect(next).not.toBe(before);
    expect(fleetRequestId(ANA).current()).toBe(next);
  });

  it('something that is not an id is not sent as one', async () => {
    window.localStorage.setItem(`tricigo:fleet-request:${ANA}`, 'nonsense');
    expect((await load())(ANA).current()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });
});
