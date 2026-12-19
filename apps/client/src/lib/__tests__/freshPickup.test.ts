import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FRESH_FIX_TIMEOUT_MS,
  PICKUP_FAR_THRESHOLD_M,
  RECENT_POSITION_MAX_AGE_MS,
  farAutomaticPickupMeters,
  isAutomaticPickup,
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
function phone(opts: { stale?: LatLng | null; recent?: LatLng | null; fresh?: LatLng | null | 'hang' | 'throw' }): PositionReader {
  return {
    lastKnown: vi.fn(async (maxAgeMs?: number) => (maxAgeMs ? opts.recent ?? null : opts.stale ?? null)),
    current: vi.fn(async () => {
      if (opts.fresh === 'throw') throw new Error('Location request timed out');
      if (opts.fresh === 'hang') return new Promise<LatLng | null>(() => {});
      return opts.fresh ?? null;
    }),
    sleep: vi.fn(async () => {}),
  };
}

describe('readRecentPosition', () => {
  it('asks the last known fix with a max age, and ignores an old one', async () => {
    const reader = phone({ stale: CAPITOLIO, fresh: SANTIAGO });
    const pos = await readRecentPosition(reader);
    expect(reader.lastKnown).toHaveBeenCalledWith(RECENT_POSITION_MAX_AGE_MS);
    expect(pos).toEqual({ location: SANTIAGO, fresh: true });
  });

  it('a slow GPS falls back to the old fix after the timeout (today: never blocks)', async () => {
    const reader = phone({ stale: CAPITOLIO, fresh: 'hang' });
    const pos = await readRecentPosition(reader);
    expect(reader.sleep).toHaveBeenCalledWith(FRESH_FIX_TIMEOUT_MS);
    expect(pos).toEqual({ location: CAPITOLIO, fresh: false });
  });

  it('a failing or denied GPS gives the old fix or nothing, never throws', async () => {
    expect(await readRecentPosition(phone({ stale: CAPITOLIO, fresh: 'throw' }))).toEqual({ location: CAPITOLIO, fresh: false });
    expect(await readRecentPosition(phone({}))).toBeNull();
  });
});

describe('refreshAutomaticPickup', () => {
  let pickup: PickupDraft | null;
  let prefetched: PickupDraft | null;
  let deps: RefreshDeps;
  const fill = vi.fn((address: string, loc: LatLng) => {
    prefetched = { address, location: loc };
    pickup = { address, location: loc };
  });

  function make(reader: PositionReader): RefreshDeps {
    return {
      reader,
      pickup: () => pickup,
      prefetched: () => prefetched,
      detectingText: DETECTING,
      canUpdatePickup: () => true,
      reverseGeocode: vi.fn(async () => 'Calle 5ta e/ 60 y 62, Playa'),
      onPosition: vi.fn(),
      fill,
    };
  }

  beforeEach(() => {
    fill.mockClear();
    // The pickup the app filled at El Capitolio from an old fix.
    prefetched = { address: 'Prado e/ Dragones y San José', location: CAPITOLIO };
    pickup = { ...prefetched };
  });

  it('moves an automatic pickup to the fresh position on return to the app', async () => {
    deps = make(phone({ stale: CAPITOLIO, recent: MIRAMAR }));
    expect(await refreshAutomaticPickup(deps)).toBe('updated');
    expect(pickup).toEqual({ address: 'Calle 5ta e/ 60 y 62, Playa', location: MIRAMAR });
    expect(deps.onPosition).toHaveBeenCalledWith({ location: MIRAMAR, fresh: true });
  });

  it('never changes a pickup the rider chose', async () => {
    pickup = { address: 'Hotel Nacional', location: { latitude: 23.1436, longitude: -82.3815 } };
    deps = make(phone({ recent: MIRAMAR }));
    expect(await refreshAutomaticPickup(deps)).toBe('kept_manual');
    expect(fill).not.toHaveBeenCalled();
    expect(pickup.address).toBe('Hotel Nacional');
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
  const prefetched = { address: 'Prado e/ Dragones y San José', location: CAPITOLIO };

  it('warns when the automatic pickup is over the threshold from the rider', () => {
    const d = farAutomaticPickupMeters({ ...prefetched }, prefetched, DETECTING, SANTIAGO);
    expect(d).toBeGreaterThan(PICKUP_FAR_THRESHOLD_M);
  });

  it('does not warn for a nearby fix, a chosen pickup or no fix', () => {
    const near = { latitude: CAPITOLIO.latitude + 0.001, longitude: CAPITOLIO.longitude }; // ~110 m
    expect(farAutomaticPickupMeters({ ...prefetched }, prefetched, DETECTING, near)).toBeNull();
    const chosen = { address: 'Hotel Nacional', location: CAPITOLIO };
    expect(farAutomaticPickupMeters(chosen, prefetched, DETECTING, SANTIAGO)).toBeNull();
    expect(farAutomaticPickupMeters({ ...prefetched }, prefetched, DETECTING, null)).toBeNull();
  });

  it('treats the placeholder and an empty pickup as automatic', () => {
    expect(isAutomaticPickup(null, null, DETECTING)).toBe(true);
    expect(isAutomaticPickup({ address: DETECTING, location: CAPITOLIO }, null, DETECTING)).toBe(true);
    expect(isAutomaticPickup({ address: 'Hotel Nacional', location: CAPITOLIO }, null, DETECTING)).toBe(false);
  });
});
