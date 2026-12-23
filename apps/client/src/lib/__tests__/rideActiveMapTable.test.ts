// TG-8 cycle 3: the active ride's map over windows × text scale × status bar × state, through
// the real proximityBannerPlace. For each cell: the banner is whole (over the map or in the
// flow under it, never cut); over the map it leaves the logo strip, "Recentrar" and the room
// under SOS; the map then has the strip free. States: searching (no banner), the driver on
// the way (pickup banner), in progress (destination banner, a delivery's two lines).
import { describe, expect, it } from 'vitest';
import { MAP_ORNAMENT_STRIP } from '@tricigo/utils';
import { RECENTER_FAB_SPACE, SOS_GAP, SOS_SIZE, SOS_TOP, proximityBannerPlace } from '../rideActiveMap';

const WINDOWS = [360, 480, 568, 640, 844, 915];
const SCALES = [1, 1.3, 2];
const INSETS = [0, 24, 59];
const STATES = [
  { name: 'searching', banner: 0 },
  { name: 'driver_on_the_way', banner: 90 },
  { name: 'in_progress', banner: 90 },
  { name: 'in_progress_delivery', banner: 112 },
];
const rows = WINDOWS.flatMap((h) => SCALES.flatMap((scale) => INSETS.flatMap((inset) =>
  STATES.map((s) => ({ h, scale, inset, state: s.name, banner: Math.round(s.banner * scale) })))));

describe('active ride map: banner whole, strip and "Recentrar" clear of SOS', () => {
  it.each(rows)('$h pt, text $scale×, inset $inset, $state', ({ h, inset, banner }) => {
    const mapHeight = Math.round(h * 0.4);
    const mapTop = 16;
    const p = proximityBannerPlace({ mapHeight, banner, insetTop: inset, mapTop });
    const free = mapHeight - p.cover;
    // The strip on the map.
    expect(free).toBeGreaterThanOrEqual(MAP_ORNAMENT_STRIP);
    if (p.overMap && banner > 0) {
      // "Recentrar" (right edge, 14 over the cover, 44 tall) under the SOS button's bottom.
      const recenterTop = mapTop + mapHeight - p.cover - RECENTER_FAB_SPACE;
      expect(recenterTop).toBeGreaterThanOrEqual(inset + SOS_TOP + SOS_SIZE + SOS_GAP);
    }
    // In the flow the banner covers nothing; over the map, exactly itself (never cut).
    expect(p.cover).toBe(p.overMap ? banner : 0);
  });
});
