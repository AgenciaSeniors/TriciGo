import { describe, it, expect, beforeEach, vi } from 'vitest';

// In-memory AsyncStorage mock. vi.mock is hoisted above the imports, so the
// service imported below already uses it.
vi.mock('@react-native-async-storage/async-storage', () => {
  const store = new Map<string, string>();
  return {
    default: {
      getItem: vi.fn((k: string) => Promise.resolve(store.get(k) ?? null)),
      setItem: vi.fn((k: string, v: string) => { store.set(k, v); return Promise.resolve(); }),
      removeItem: vi.fn((k: string) => { store.delete(k); return Promise.resolve(); }),
      __store: store,
    },
  };
});

// Keep this import static. Inside a test, the first import loads the module
// and the whole @tricigo/utils barrel within that test's 5 s timeout, which
// ran out when every package's suite ran in parallel.
import { recentAddressService } from '../recentAddresses';

const KEY = '@tricigo/recent_addresses';

async function seedStorage(rows: unknown) {
  const AsyncStorage = (await import('@react-native-async-storage/async-storage')).default;
  await AsyncStorage.setItem(KEY, JSON.stringify(rows));
}

async function readStorage(): Promise<unknown> {
  const AsyncStorage = (await import('@react-native-async-storage/async-storage')).default;
  const raw = await AsyncStorage.getItem(KEY);
  return raw ? JSON.parse(raw) : null;
}

beforeEach(async () => {
  const AsyncStorage = (await import('@react-native-async-storage/async-storage')).default;
  await AsyncStorage.removeItem(KEY);
});

describe('recentAddressService.add (isFinite guard)', () => {
  // The regression this guards: cross-street SUGGESTIONS carry
  // { latitude: NaN, longitude: NaN, needsResolution: true } on purpose so a
  // caller that ignored the flag would fail loudly. If one of those ever
  // reached `add()`, haversineDistance(_, NaN) = NaN and `NaN > 50` is false,
  // so the dedupe would never remove it — the poisoned row would stay in
  // recents forever and crash the map every time it was rendered.
  it('rejects a NaN coordinate — returns the existing list unchanged', async () => {
    await seedStorage([
      { address: 'Calle 23 e/ L y M', latitude: 23.137, longitude: -82.383, timestamp: 1 },
    ]);
    const out = await recentAddressService.add('Callejón de los Protestantes', NaN, NaN);
    expect(out).toHaveLength(1);
    expect(out[0]!.address).toBe('Calle 23 e/ L y M');
  });

  it('rejects an Infinity coordinate', async () => {
    const out = await recentAddressService.add('bad', Number.POSITIVE_INFINITY, 0);
    expect(out).toHaveLength(0);
  });

  it('accepts a valid coordinate', async () => {
    const out = await recentAddressService.add('Vedado', 23.137, -82.383);
    expect(out).toHaveLength(1);
    expect(out[0]!.latitude).toBe(23.137);
  });
});

describe('recentAddressService.add (TG-105: close is not the same address)', () => {
  it('keeps two houses 11 m apart, and replaces the same house written another way', async () => {
    await recentAddressService.add('Calle 23 #100, Vedado', 23.13, -82.39);
    await recentAddressService.add('Calle 23 #110, Vedado', 23.1301, -82.39);
    const out = await recentAddressService.add('Calle 23 No. 100 e/ L y M, Vedado', 23.1300, -82.3901);
    expect(out.map((r) => r.address)).toEqual(['Calle 23 No. 100 e/ L y M, Vedado', 'Calle 23 #110, Vedado']);
  });

  it('still replaces the same place within 50 m', async () => {
    await recentAddressService.add('Hotel Nacional, Calle O', 23.1426, -82.381);
    const out = await recentAddressService.add('Hotel Nacional, Calle O esq. 21, Vedado', 23.1427, -82.381);
    expect(out.map((r) => r.address)).toEqual(['Hotel Nacional, Calle O esq. 21, Vedado']);
    const near = await recentAddressService.add('Cerca de Vedado', 23.1427, -82.381);
    expect(near.map((r) => r.address)).toEqual(['Cerca de Vedado']);
  });
});

describe('recentAddressService.getAll (self-heal)', () => {
  it('drops rows with non-finite coordinates and rewrites storage', async () => {
    await seedStorage([
      { address: 'good', latitude: 23.137, longitude: -82.383, timestamp: 1 },
      { address: 'nan', latitude: NaN, longitude: NaN, timestamp: 2 },
      { address: 'null-lng', latitude: 22.5, longitude: null, timestamp: 3 },
      { address: 'infinity', latitude: Number.NEGATIVE_INFINITY, longitude: -80, timestamp: 4 },
      { address: 'still-good', latitude: 21.4, longitude: -77.9, timestamp: 5 },
    ]);
    const out = await recentAddressService.getAll();
    expect(out.map(r => r.address)).toEqual(['good', 'still-good']);

    // Give the fire-and-forget rewrite a tick to land, then confirm storage
    // was rewritten without the poisoned rows.
    await new Promise(r => setTimeout(r, 0));
    const persisted = await readStorage();
    expect(Array.isArray(persisted)).toBe(true);
    expect((persisted as { address: string }[]).map(r => r.address)).toEqual(['good', 'still-good']);
  });

  it('returns empty list when storage is empty', async () => {
    const out = await recentAddressService.getAll();
    expect(out).toEqual([]);
  });

  it('returns empty list when storage holds a non-array', async () => {
    await seedStorage({ oops: true });
    const out = await recentAddressService.getAll();
    expect(out).toEqual([]);
  });
});

describe('recentAddressService.add (notes for the driver)', () => {
  it('stores the rider notes with the address', async () => {
    const out = await recentAddressService.add('Casa', 23.137, -82.383, '#302 apto 4');
    expect(out[0]!.notes).toBe('#302 apto 4');
  });

  it('omits the notes key when there are none', async () => {
    const out = await recentAddressService.add('Vedado', 23.137, -82.383);
    expect(out[0]).not.toHaveProperty('notes');
  });

  it('lets the newest notes win over an older row at the same place', async () => {
    await recentAddressService.add('Casa', 23.137, -82.383, 'viejo');
    const out = await recentAddressService.add('Casa', 23.137, -82.383, 'nuevo');
    expect(out).toHaveLength(1);
    expect(out[0]!.notes).toBe('nuevo');
  });
});
