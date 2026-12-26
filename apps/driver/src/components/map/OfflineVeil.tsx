import { StyleSheet, View } from 'react-native';
import { MAPBOX_LOGO_WIDTH, MAP_ORNAMENT_HEIGHT, MAP_ORNAMENT_MARGIN, placeMapOrnaments, type MapOrnamentCovers } from '@tricigo/utils';

/** The logo, the "i" button beside it (24 points, rounded up) and a margin on each side. */
const ROW_WIDTH = MAPBOX_LOGO_WIDTH + 28 + 2 * MAP_ORNAMENT_MARGIN;
const ROW_HEIGHT = MAP_ORNAMENT_HEIGHT + MAP_ORNAMENT_MARGIN;

/**
 * A veil of the map's own land over the home while the driver is offline: calmer in both themes. It
 * goes round the Mapbox logo and the "i", which stay uncovered (Mapbox's terms, TG-8); being the
 * colour of the land, the gap does not show. `covers`: what the map places them with.
 */
export function OfflineVeil({ color, covers }: { color: string; covers: MapOrnamentCovers & { mapHeight: number } }) {
  const top = Math.round(covers.mapHeight - placeMapOrnaments(covers) - MAP_ORNAMENT_HEIGHT - MAP_ORNAMENT_MARGIN / 2);
  const parts = [
    { top: 0, left: 0, height: Math.max(0, top) },
    { top, left: ROW_WIDTH, height: ROW_HEIGHT },
    { top: top + ROW_HEIGHT, left: 0, bottom: 0 },
  ];
  return parts.map((part, i) => (
    <View key={i} testID="offline-veil" pointerEvents="none" style={[styles.veil, part, { backgroundColor: color }]} />
  ));
}

const styles = StyleSheet.create({ veil: { position: 'absolute', right: 0, opacity: 0.35 } });
