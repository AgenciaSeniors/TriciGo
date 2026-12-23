// TG8-C4-03 (cross-review tg8-map-attribution-c4): with the home sheet pulled all the way up,
// the high-demand notice raised the top cover from 84 to 146 px. The library's dynamic stop
// merged into the capped top one, the index the sheet held (3) no longer existed, and gorhom
// returns without moving when detents[currentIndex] is undefined: the sheet stayed at 128,
// over the logo's strip. The detents here are worked out by the installed library's own
// useAnimatedDetents, and the sheet's index goes through sheetIndexAfterStopsChange.
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { homeSheetStops, sheetIndexAfterStopsChange } from '../homeSheetStops';

vi.mock('react-native-reanimated', () => ({ useDerivedValue: (fn: () => unknown) => ({ get: fn, value: fn() }) }));
// The hook's own file; its two imports that would load react-native are swapped for the
// constant and the pure function it uses.
vi.mock('../../../../../node_modules/@gorhom/bottom-sheet/src/constants', () => ({ INITIAL_LAYOUT_VALUE: -999 }));
vi.mock('../../../../../node_modules/@gorhom/bottom-sheet/src/utilities', () =>
  import('../../../../../node_modules/@gorhom/bottom-sheet/src/utilities/normalizeSnapPoint'));
const LIB = join(__dirname, '../../../../../node_modules/@gorhom/bottom-sheet/src');

type Detents = { detents?: number[] };
async function libraryDetents(stops: (string | number)[], container: number, content: number, handle: number, cap: number | undefined) {
  // The hook only wraps a worklet in useDerivedValue, mocked above to run it once.
  const { useAnimatedDetents: computeDetents } = await import(join(LIB, 'hooks/useAnimatedDetents.ts'));
  const layout = { get: () => ({ containerHeight: container, handleHeight: handle, contentHeight: content }) };
  const state = computeDetents(stops, layout, true, cap, false, false) as { get: () => Detents };
  return state.get().detents ?? [];
}

const CONTAINER = 576;
const CONTENT = 396;
const HANDLE = 24;
const STRIP = 44;
const ONLINE = ['18%', '45%', '85%'];

async function at(topCover: number) {
  const cap = CONTAINER - topCover - STRIP;
  const fit = homeSheetStops(ONLINE, 1, CONTAINER, cap);
  const sheetCap = fit.capped ? cap : undefined;
  return { stops: fit.stops, detents: await libraryDetents(fit.stops, CONTAINER, CONTENT, HANDLE, sheetCap), limit: topCover + STRIP };
}

describe('the expanded home sheet follows a change of its top limit', () => {
  it('the library alone keeps an index that no longer exists (the reproduced case)', async () => {
    const before = await at(84);
    const after = await at(146);
    expect(before.detents).toEqual([472.32, 316.8, 156, 128]);
    expect(after.detents).toEqual([472.32, 316.8, 190]);
    expect(after.detents[before.detents.length - 1]).toBeUndefined();
  });

  it.each([[84, 146], [146, 84], [84, 84], [146, 146]])('cover %d → %d: the sheet ends on a stop under the limit', async (from, to) => {
    const before = await at(from);
    const after = await at(to);
    for (let index = 0; index < before.detents.length; index++) {
      const next = sheetIndexAfterStopsChange(index, after.stops.length);
      const resting = next === 'top' ? after.detents.length - 1 : index;
      const position = after.detents[resting];
      expect(position, `index ${index}`).toBeDefined();
      expect(position!).toBeGreaterThanOrEqual(after.limit - 1e-6);
      // A position that is still a stop stays where it is.
      if (index < after.detents.length) expect(position).toBe(after.detents[index]);
    }
  });
});
