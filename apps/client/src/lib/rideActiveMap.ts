import { MAP_ORNAMENT_STRIP, overlayFitsOverMap } from '@tricigo/utils';

/** "Recentrar"'s room over the map's bottom cover: 14 pt margin and 44 pt tall (RideMapView). */
export const RECENTER_FAB_SPACE = 14 + 44;
/** The floating SOS button: its top under the status bar, its size, and the gap kept under it. */
export const SOS_TOP = 12;
export const SOS_SIZE = 56;
export const SOS_GAP = 8;
/** The active ride screen's top padding: where the map's top is until it is measured. */
const SCREEN_TOP_PAD = 16;

/**
 * TG8-04, TG8-C3-04: where the proximity banner goes on the active ride's map. Over the
 * map it must leave the logo's strip, "Recentrar" and the room under the floating SOS
 * button (both on the right edge); taller, it goes in the flow right under the map,
 * whole (its content first). `cover` is what it then covers of the map's bottom.
 */
export function proximityBannerPlace(m: {
  mapHeight: number;
  banner: number;
  insetTop: number;
  mapTop: number | null | undefined;
}): { overMap: boolean; cover: number } {
  const top = typeof m.mapTop === 'number' && Number.isFinite(m.mapTop) ? m.mapTop : SCREEN_TOP_PAD;
  const sosRoom = Math.max(0, m.insetTop + SOS_TOP + SOS_SIZE + SOS_GAP - top);
  const overMap = overlayFitsOverMap(m.mapHeight, m.banner, Math.max(MAP_ORNAMENT_STRIP, RECENTER_FAB_SPACE + sosRoom));
  return { overMap, cover: overMap ? m.banner : 0 };
}
