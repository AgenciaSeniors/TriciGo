// TG8-C3-05 (cross-review tg8-map-attribution-c3): every stop of the driver home sheet
// goes through the strip's cap, with no repeated heights and the initial index on the
// list that is left. When the cap would sink below the sheet's resting stop, the
// ladder is master's (rule 3: the content comes first).
import { describe, expect, it } from 'vitest';
import { MAP_ORNAMENT_HEIGHT, MAP_ORNAMENT_MARGIN, sheetMaxForFreeStrip } from '@tricigo/utils';
import { homeSheetStops } from '../homeSheetStops';

const OFFLINE = ['45%', '65%', '85%'];
const ONLINE = ['18%', '45%', '85%'];

describe('homeSheetStops', () => {
  it('the reviewer’s case: 296 pt above the tabs, an 84 pt header, the offline ladder', () => {
    const cap = sheetMaxForFreeStrip({ containerHeight: 296, top: 84, wanted: 296 * 0.85 });
    const r = homeSheetStops(OFFLINE, 0, 296, cap);
    expect(r.stops).toEqual([133.2, 168]);
    expect(r.initialIndex).toBe(0);
    // Gorhom's detents are the container minus each height: the highest is still under the logo.
    const highestTop = 296 - Math.max(...(r.stops as number[]));
    expect(highestTop).toBeGreaterThanOrEqual(84 + MAP_ORNAMENT_MARGIN + MAP_ORNAMENT_HEIGHT);
  });

  it('online: three stops, the resting one keeps its index', () => {
    const r = homeSheetStops(ONLINE, 1, 296, 168);
    expect(r.stops).toEqual([53.28, 133.2, 168]);
    expect(r.initialIndex).toBe(1);
  });

  it('no repeated heights', () => {
    const r = homeSheetStops(OFFLINE, 0, 200, 50);
    expect(r).toEqual({ stops: OFFLINE, initialIndex: 0, capped: false });
    const s = homeSheetStops(['45%', '65%', 168], 1, 296, 150);
    expect(new Set(s.stops).size).toBe(s.stops.length);
  });

  it('cap below the resting stop: master’s ladder', () => {
    expect(homeSheetStops(OFFLINE, 0, 296, 100)).toEqual({ stops: OFFLINE, initialIndex: 0, capped: false });
  });

  it('nothing measured: master’s ladder', () => {
    expect(homeSheetStops(ONLINE, 1, null, 168)).toEqual({ stops: ONLINE, initialIndex: 1, capped: false });
    expect(homeSheetStops(ONLINE, 1, 600, undefined)).toEqual({ stops: ONLINE, initialIndex: 1, capped: false });
  });
});
