import { useState } from 'react';
import { haversineDistance, type GeoPoint } from '@tricigo/utils';

/** Mapbox says the camera changed on every frame it moves: this long without a word, and it has
 *  stopped. A slow phone can take more than a tenth of a second between two frames. */
const QUIET_MS = 250;
/** From asking for a trip to its first frame the map has not moved yet, and a slow phone takes its time. */
const TAKE_OFF_MS = 400;
/** The camera also says it changed when it stays on the same place (a turn, a zoom, the first draw). */
const SAME_PLACE_M = 1;

export interface MapRest {
  /** The camera changed, and this is its middle now, if it said. */
  moved: (center: GeoPoint | null) => void;
  /** The app sent the camera somewhere, and it takes this long to arrive. */
  sent: (durationMs: number) => void;
  /** A finger on the map ends the trip the app had started. */
  touched: () => void;
  /** The map is not moving now. */
  isStill: () => boolean;
  /** Waits for the map to stop, at most this long: false when it did not. */
  stopped: (patienceMs: number) => Promise<boolean>;
}

/**
 * Whether the map is still moving under the pin (TG-355). A point taken while it moves is the one from
 * before, or one on the way that nobody chose. `onMapIdle` does not say it: it also waits for the
 * streets to come down, which on a slow network is long after the map stopped.
 *
 * The clock is the phone's uptime, not its time of day, which the network can move back an hour.
 */
export function useMapRest(): MapRest {
  return useState(createMapRest)[0];
}

function createMapRest(): MapRest {
  let changedAt = -Infinity;
  let landsAt = -Infinity;
  let place: GeoPoint | null = null;
  const msLeft = () => Math.max(changedAt + QUIET_MS, landsAt) - performance.now();
  return {
    moved: (center) => {
      if (place && center && haversineDistance(place, center) < SAME_PLACE_M) return;
      place = center;
      changedAt = performance.now();
    },
    sent: (durationMs) => { landsAt = performance.now() + TAKE_OFF_MS + durationMs; },
    touched: () => { landsAt = -Infinity; },
    isStill: () => msLeft() <= 0,
    stopped: async (patienceMs) => {
      const giveUpAt = performance.now() + patienceMs;
      for (let left = msLeft(); left > 0; left = msLeft()) {
        const patience = giveUpAt - performance.now();
        if (patience <= 0) return false;
        await new Promise((resolve) => setTimeout(resolve, Math.min(left, patience)));
      }
      return true;
    },
  };
}
