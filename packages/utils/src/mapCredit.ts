// ============================================================
// TriciGo — where the Mapbox logo and the "i" go (TG-8)
//
// Every map of the two apps shows both, in one row just above whatever
// covers its bottom edge.
//
// Whole points only: Android reads each margin with `getInt`
// (`setPosAndMargins` in RNMBXMapView.kt) and drops the fraction. iOS
// measures from the safe area, not from the edge of the map
// (`safeAreaLayoutGuide` in OrnamentsManager.swift), so there the home
// bar's inset comes off the height.
// ============================================================

/** Points: the gap around the row, and what the SDK's logo and "i" take. */
export const MAP_CREDIT = { margin: 8, logoWidth: 88, infoSize: 24 } as const;

/** What a centred label leaves free on each side of the row. */
export const MAP_CREDIT_SIDE: number = MAP_CREDIT.margin + MAP_CREDIT.logoWidth + MAP_CREDIT.margin;

export interface MapCreditPlace {
  /** Height drawn over the map's bottom edge. Not a number counts as 0. */
  covered?: number | null;
  /** The map's own height: the row never leaves it by the top. */
  mapHeight?: number | null;
  /** iOS only: the home bar's inset, on a map that reaches the bottom of the phone. */
  safeBottom?: number;
  /** The "i" in the right corner, when a label sits between the two. */
  apart?: boolean;
}

/** The four ornament props of `MapboxGL.MapView`, ready to spread. */
export interface MapCreditProps {
  logoEnabled: true;
  attributionEnabled: true;
  logoPosition: { bottom: number; left: number };
  attributionPosition: { bottom: number; left: number } | { bottom: number; right: number };
}

export function mapCredit(place: MapCreditPlace = {}): MapCreditProps {
  const { margin, logoWidth, infoSize } = MAP_CREDIT;
  const { covered, mapHeight, safeBottom = 0, apart = false } = place;

  const aboveCover = (Number.isFinite(covered) ? Number(covered) : 0) + margin;
  const underTop = Number.isFinite(mapHeight) ? Number(mapHeight) - infoSize - margin : Infinity;
  const bottom = Math.round(Math.max(0, Math.min(aboveCover, underTop) - safeBottom));

  return {
    logoEnabled: true,
    attributionEnabled: true,
    logoPosition: { bottom, left: margin },
    attributionPosition: apart ? { bottom, right: margin } : { bottom, left: margin + logoWidth },
  };
}
