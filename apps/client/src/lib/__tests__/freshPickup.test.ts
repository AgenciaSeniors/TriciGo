import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FRESH_FIX_TIMEOUT_MS,
  acceptFix,
  beginPositionRead,
  canWriteAutoPickup,
  claimAutoPickupWrite,
  getLatestFix,
  getLatestFixVersion,
  resetPositionOwnerForTests,
  PICKUP_FAR_THRESHOLD_M,
  RECENT_POSITION_MAX_AGE_MS,
  farAutomaticPickupMeters,
  isAutomaticPickup,
  pickupIdentity,
  readRecentPosition,
  refreshAutomaticPickup,
  type LatLng,
  type PickupDraft,
  type PositionReader,
  type RefreshDeps,
} from '../freshPickup';

const DETECTING = 'Detectando dirección...';
const CAPITOLIO: LatLng = { latitude: 23.1352, longitude: -82.3597 };
const MIRAMAR: LatLng = { latitude: 23.1203, longitude: -82.4253 };
const SANTIAGO: LatLng = { latitude: 20.0247, longitude: -75.8219 };

/** A phone whose last known fix is `stale` (old) and whose GPS answers `fresh`. */
function phone(opts: {
  stale?: LatLng | null; recent?: LatLng | null; fresh?: LatLng | null | 'hang' | 'throw';
  precise?: LatLng | null | 'hang' | 'throw';
}): PositionReader {
  const answer = (v: LatLng | null | 'hang' | 'throw' | undefined) => {
    if (v === 'throw') throw new Error('Location request timed out');
    if (v === 'hang') return new Promise<LatLng | null>(() => {});
    return v ?? null;
  };
  return {
    lastKnown: vi.fn(async (maxAgeMs?: number) => (maxAgeMs ? opts.recent ?? null : opts.stale ?? null)),
    current: vi.fn(async () => answer(opts.fresh)),
    precise: vi.fn(async () => answer(opts.precise)),
    sleep: vi.fn(async () => {}),
  };
}

beforeEach(() => resetPositionOwnerForTests());

describe('readRecentPosition', () => {
  it('asks the last known fix with a max age, and ignores an old one', async () => {
    const reader = phone({ stale: CAPITOLIO, fresh: SANTIAGO });
    const pos = await readRecentPosition(reader);
    expect(reader.lastKnown).toHaveBeenCalledWith(RECENT_POSITION_MAX_AGE_MS);
    expect(pos).toEqual({ location: SANTIAGO, accuracy: null, fresh: true });
  });

  it('a slow GPS falls back to the old fix after the timeout (today: never blocks)', async () => {
    const reader = phone({ stale: CAPITOLIO, fresh: 'hang' });
    const pos = await readRecentPosition(reader);
    expect(reader.sleep).toHaveBeenCalledWith(FRESH_FIX_TIMEOUT_MS);
    expect(pos).toEqual({ location: CAPITOLIO, accuracy: null, fresh: false });
  });

  it('a failing or denied GPS gives the old fix or nothing, never throws', async () => {
    expect(await readRecentPosition(phone({ stale: CAPITOLIO, fresh: 'throw' }))).toEqual({ location: CAPITOLIO, accuracy: null, fresh: false });
    expect(await readRecentPosition(phone({}))).toBeNull();
  });

  // B7: a recent fix 2 km off gets the bounded high-accuracy try the base had.
  it('a recent but imprecise fix gives way to a more precise one', async () => {
    const reader = phone({ recent: { ...CAPITOLIO, accuracy: 2000 } as LatLng, precise: { ...MIRAMAR, accuracy: 10 } as LatLng });
    const pos = await readRecentPosition(reader);
    expect(reader.precise).toHaveBeenCalledTimes(1);
    expect(pos).toEqual({ location: MIRAMAR, accuracy: 10, fresh: true });
  });

  it('a slow, denied or worse precise fix keeps the imprecise one (booking never waits forever)', async () => {
    for (const precise of ['hang', 'throw', { ...MIRAMAR, accuracy: 3000 }] as const) {
      const pos = await readRecentPosition(phone({ recent: { ...CAPITOLIO, accuracy: 2000 } as LatLng, precise: precise as LatLng }));
      expect(pos?.location).toEqual(CAPITOLIO);
    }
  });

  it('a precise fix is not asked when the first one is already precise', async () => {
    const reader = phone({ recent: { ...CAPITOLIO, accuracy: 15 } as LatLng, precise: MIRAMAR });
    await readRecentPosition(reader);
    expect(reader.precise).not.toHaveBeenCalled();
  });
});

describe('position owner', () => {
  // B5/B6: the read that started later wins, whichever answers first.
  it('an older read that answers late never replaces a newer fix or pickup', () => {
    const miramar = beginPositionRead();
    const santiago = beginPositionRead();
    expect(acceptFix(santiago, { location: SANTIAGO, fresh: true })).toBe(true);
    expect(claimAutoPickupWrite(santiago)).toBe(true);
    expect(acceptFix(miramar, { location: MIRAMAR, fresh: true })).toBe(false);
    expect(claimAutoPickupWrite(miramar)).toBe(false);
    expect(getLatestFix()).toEqual(SANTIAGO);
  });

  it('an older read that answers first is overwritten by the newer one', () => {
    const first = beginPositionRead();
    const second = beginPositionRead();
    expect(acceptFix(first, { location: CAPITOLIO, fresh: true })).toBe(true);
    expect(acceptFix(second, { location: MIRAMAR, fresh: true })).toBe(true);
    expect(getLatestFix()).toEqual(MIRAMAR);
  });

  // B5 (round 2): a newer read that only accepts a fix (same spot, no write)
  // still invalidates an older read's pending pickup write.
  it('a newer accepted fix invalidates an older read that has not written yet', () => {
    const miramar = beginPositionRead();
    expect(acceptFix(miramar, { location: MIRAMAR, fresh: true })).toBe(true);
    const havana = beginPositionRead();
    expect(acceptFix(havana, { location: CAPITOLIO, fresh: true })).toBe(true);
    expect(canWriteAutoPickup(miramar)).toBe(false);
    expect(claimAutoPickupWrite(miramar)).toBe(false);
    expect(getLatestFix()).toEqual(CAPITOLIO);
  });

  it('the real refresh: an older geocode released after a newer same-spot read writes nothing', async () => {
    let pickup: PickupDraft | null = { address: 'Prado e/ Dragones y San José', location: CAPITOLIO, auto: true };
    const written: LatLng[] = [];
    const run = (loc: LatLng, geocode: () => Promise<string | null>) => {
      const id = beginPositionRead();
      return refreshAutomaticPickup({
        reader: phone({ recent: loc }),
        pickup: () => pickup,
        detectingText: DETECTING,
        canUpdatePickup: () => true,
        reverseGeocode: geocode,
        onPosition: (pos) => acceptFix(id, pos),
        fill: (address, l) => {
          if (!claimAutoPickupWrite(id)) return false;
          pickup = { address, location: l, auto: true };
          written.push(l);
          return true;
        },
        stillLatest: () => canWriteAutoPickup(id),
      });
    };
    let releaseMiramar!: (v: string) => void;
    const older = run(MIRAMAR, () => new Promise((r) => { releaseMiramar = r; }));
    await new Promise((r) => setTimeout(r, 0));
    expect(await run(CAPITOLIO, async () => 'unused')).toBe('same_spot');
    releaseMiramar('Quinta Avenida e/ 60 y 62, Playa');
    expect(await older).toBe('superseded');
    expect(written).toHaveLength(0);
    expect(pickup!.location).toEqual(CAPITOLIO);
    expect(getLatestFix()).toEqual(CAPITOLIO);
  });

  // Emulator regression (fe26d57): a read that never writes the pickup (map
  // centre) must not close it to the reads that do while it is still empty.
  it('a newer fix of a read that writes no pickup leaves the pickup open', () => {
    const pickupRead = beginPositionRead();
    const mapRead = beginPositionRead();
    expect(acceptFix(mapRead, { location: MIRAMAR, fresh: true }, Date.now(), { writesPickup: false })).toBe(true);
    expect(acceptFix(pickupRead, { location: MIRAMAR, fresh: true })).toBe(false);
    expect(canWriteAutoPickup(pickupRead, MIRAMAR)).toBe(true);
    expect(claimAutoPickupWrite(pickupRead, MIRAMAR)).toBe(true);
    expect(getLatestFix()).toEqual(MIRAMAR);
  });

  // R5-B1: the newer fix of a map read is elsewhere: the older read's point is superseded.
  it('a point a newer map read superseded is never claimed', () => {
    const pickupRead = beginPositionRead();
    expect(acceptFix(pickupRead, { location: MIRAMAR, fresh: true })).toBe(true);
    const mapRead = beginPositionRead();
    expect(acceptFix(mapRead, { location: CAPITOLIO, fresh: true }, Date.now(), { writesPickup: false })).toBe(true);
    expect(canWriteAutoPickup(pickupRead, MIRAMAR)).toBe(false);
    expect(claimAutoPickupWrite(pickupRead, MIRAMAR)).toBe(false);
    expect(claimAutoPickupWrite(pickupRead)).toBe(false);
    expect(getLatestFixVersion()).toEqual({ version: mapRead, location: CAPITOLIO });
  });

  it('the real refresh fills an empty pickup after losing the fix to a map read', async () => {
    let pickup: PickupDraft | null = null;
    const id = beginPositionRead();
    const mapRead = beginPositionRead();
    acceptFix(mapRead, { location: MIRAMAR, fresh: true }, Date.now(), { writesPickup: false });
    const outcome = await refreshAutomaticPickup({
      reader: phone({ recent: MIRAMAR }),
      pickup: () => pickup,
      detectingText: DETECTING,
      canUpdatePickup: () => true,
      reverseGeocode: async () => 'Quinta Avenida e/ 60 y 62, Playa',
      onPosition: (pos) => acceptFix(id, pos),
      fill: (address, l) => {
        if (!claimAutoPickupWrite(id, l)) return false;
        pickup = { address, location: l, auto: true };
        return true;
      },
      stillLatest: (p) => canWriteAutoPickup(id, p),
    });
    expect(outcome).toBe('updated');
    expect(pickup!.location).toEqual(MIRAMAR);
  });

  it('an old fix is never the latest; a fix expires by age', () => {
    expect(acceptFix(beginPositionRead(), { location: CAPITOLIO, fresh: false })).toBe(false);
    acceptFix(beginPositionRead(), { location: MIRAMAR, fresh: true }, 1_000);
    expect(getLatestFix(30_000, 20_000)).toEqual(MIRAMAR);
    expect(getLatestFix(30_000, 40_000)).toBeNull();
  });
});

describe('refreshAutomaticPickup', () => {
  let pickup: PickupDraft | null;
  let deps: RefreshDeps;
  let latest = true;
  const fill = vi.fn((address: string, loc: LatLng) => {
    pickup = { address, location: loc, auto: true };
    return true;
  });

  function make(reader: PositionReader): RefreshDeps {
    return {
      reader,
      pickup: () => pickup,
      detectingText: DETECTING,
      canUpdatePickup: () => true,
      reverseGeocode: vi.fn(async () => 'Calle 5ta e/ 60 y 62, Playa'),
      onPosition: vi.fn(() => true),
      fill,
      stillLatest: () => latest,
    };
  }

  beforeEach(() => {
    fill.mockClear();
    latest = true;
    // The pickup the app filled at El Capitolio from an old fix.
    pickup = { address: 'Prado e/ Dragones y San José', location: CAPITOLIO, auto: true };
  });

  it('moves an automatic pickup to the fresh position on return to the app', async () => {
    deps = make(phone({ stale: CAPITOLIO, recent: MIRAMAR }));
    expect(await refreshAutomaticPickup(deps)).toBe('updated');
    expect(pickup).toEqual({ address: 'Calle 5ta e/ 60 y 62, Playa', location: MIRAMAR, auto: true });
    expect(deps.onPosition).toHaveBeenCalledWith({ location: MIRAMAR, accuracy: null, fresh: true });
  });

  it('never changes a pickup the rider chose', async () => {
    pickup = { address: 'Hotel Nacional', location: { latitude: 23.1436, longitude: -82.3815 } };
    deps = make(phone({ recent: MIRAMAR }));
    expect(await refreshAutomaticPickup(deps)).toBe('kept_manual');
    expect(fill).not.toHaveBeenCalled();
    expect(pickup.address).toBe('Hotel Nacional');
  });

  // B4: same address and point, but confirmed by the rider: it is theirs.
  it('a pickup the rider confirmed on the automatic point stays, with its note', async () => {
    pickup = { address: 'Prado e/ Dragones y San José', location: CAPITOLIO, notes: 'Puerta azul' };
    deps = make(phone({ recent: MIRAMAR }));
    expect(await refreshAutomaticPickup(deps)).toBe('kept_manual');
    expect(pickup).toEqual({ address: 'Prado e/ Dragones y San José', location: CAPITOLIO, notes: 'Puerta azul' });
  });

  it('keeps a pickup the rider chose while the address was looked up', async () => {
    deps = make(phone({ recent: MIRAMAR }));
    deps.reverseGeocode = vi.fn(async () => {
      pickup = { address: 'Coppelia', location: { latitude: 23.1395, longitude: -82.3830 } };
      return 'Calle 5ta';
    });
    expect(await refreshAutomaticPickup(deps)).toBe('kept_manual');
    expect(fill).not.toHaveBeenCalled();
  });

  it('writes nothing when a later read overtook it during the lookup', async () => {
    deps = make(phone({ recent: MIRAMAR }));
    deps.reverseGeocode = vi.fn(async () => { latest = false; return 'Calle 5ta'; });
    expect(await refreshAutomaticPickup(deps)).toBe('superseded');
    expect(fill).not.toHaveBeenCalled();
  });

  it('a slow or failing GPS keeps today\'s pickup (no update from an old fix)', async () => {
    deps = make(phone({ stale: CAPITOLIO, fresh: 'throw' }));
    expect(await refreshAutomaticPickup(deps)).toBe('stale_only');
    expect(fill).not.toHaveBeenCalled();
    deps = make(phone({}));
    expect(await refreshAutomaticPickup(deps)).toBe('no_position');
    expect(pickup?.location).toEqual(CAPITOLIO);
  });

  it('does not look the address up again for the same spot', async () => {
    deps = make(phone({ recent: { latitude: CAPITOLIO.latitude + 0.0001, longitude: CAPITOLIO.longitude } }));
    expect(await refreshAutomaticPickup(deps)).toBe('same_spot');
    expect(deps.reverseGeocode).not.toHaveBeenCalled();
  });
});

describe('farAutomaticPickupMeters', () => {
  const auto = { address: 'Prado e/ Dragones y San José', location: CAPITOLIO, auto: true };

  it('warns when the automatic pickup is over the threshold from the rider', () => {
    const d = farAutomaticPickupMeters(auto, DETECTING, SANTIAGO);
    expect(d).toBeGreaterThan(PICKUP_FAR_THRESHOLD_M);
  });

  it('does not warn for a nearby fix, a chosen pickup or no fix', () => {
    const near = { latitude: CAPITOLIO.latitude + 0.001, longitude: CAPITOLIO.longitude }; // ~110 m
    expect(farAutomaticPickupMeters(auto, DETECTING, near)).toBeNull();
    const chosen = { address: 'Prado e/ Dragones y San José', location: CAPITOLIO };
    expect(farAutomaticPickupMeters(chosen, DETECTING, SANTIAGO)).toBeNull();
    expect(farAutomaticPickupMeters(auto, DETECTING, null)).toBeNull();
  });

  it('only the auto flag makes a pickup automatic, never the address or point', () => {
    expect(isAutomaticPickup(null)).toBe(true);
    expect(isAutomaticPickup({ address: DETECTING, location: CAPITOLIO, auto: true })).toBe(true);
    expect(isAutomaticPickup({ address: 'Prado e/ Dragones y San José', location: CAPITOLIO })).toBe(false);
  });
});

describe('pickupIdentity', () => {
  const trip = '23.1,-82.3';
  it('a placeholder label resolving on the same point is the same pickup only when asked', () => {
    const placeholder: PickupDraft = { address: 'Detectando dirección...', location: CAPITOLIO, auto: true };
    const resolved: PickupDraft = { address: 'Prado e/ Dragones y San José', location: CAPITOLIO, auto: true };
    expect(pickupIdentity(placeholder, trip, 1250, { withAddress: false }))
      .toBe(pickupIdentity(resolved, trip, 1250, { withAddress: false }));
    expect(pickupIdentity(placeholder, trip, 1250)).not.toBe(pickupIdentity(resolved, trip, 1250));
    // Another point or another price is always a change.
    expect(pickupIdentity({ ...resolved, location: MIRAMAR }, trip, 1250, { withAddress: false }))
      .not.toBe(pickupIdentity(placeholder, trip, 1250, { withAddress: false }));
    expect(pickupIdentity(resolved, trip, 1300, { withAddress: false }))
      .not.toBe(pickupIdentity(placeholder, trip, 1250, { withAddress: false }));
  });
});

describe('TG-355 round 6 (R1): a known position keeps its own age', () => {
  const AT = 1_800_000_000_000;
  it('a last known fix 110 s old is accepted, but is not a 30 s position', async () => {
    const reader: PositionReader = {
      lastKnown: vi.fn(async (maxAgeMs?: number) =>
        (maxAgeMs && maxAgeMs >= 110_000 ? { ...CAPITOLIO, accuracy: 10, timestamp: AT - 110_000 } : null)),
      current: vi.fn(async () => { throw new Error('Location request timed out'); }),
      sleep: vi.fn(async () => {}),
    };
    const pos = await readRecentPosition(reader);
    expect(pos?.fresh).toBe(true);
    expect(acceptFix(beginPositionRead(), pos!, AT)).toBe(true);
    expect(getLatestFix(Infinity, AT)).toEqual(CAPITOLIO);
    expect(getLatestFix(30_000, AT)).toBeNull();
    // The request's own read fails (no 30 s fix, GPS throws): still no position.
    const check = await readRecentPosition(reader, 30_000);
    expect(check).toBeNull();
    expect(getLatestFix(30_000, AT)).toBeNull();
  });

  it('a fix without a time is taken now, and a time in the future never makes it younger', () => {
    expect(acceptFix(beginPositionRead(), { location: CAPITOLIO, fresh: true }, AT)).toBe(true);
    expect(getLatestFix(30_000, AT + 29_000)).toEqual(CAPITOLIO);
    expect(acceptFix(beginPositionRead(), { location: MIRAMAR, fresh: true, at: AT + 60_000 }, AT)).toBe(true);
    expect(getLatestFix(30_000, AT + 31_000)).toBeNull();
  });
});
