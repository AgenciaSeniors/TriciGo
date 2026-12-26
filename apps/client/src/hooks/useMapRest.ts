import { useState } from 'react';

/** Mapbox says the camera changed on every frame it moves: this long without a word, and it has
 *  stopped. A slow phone can take more than a tenth of a second between two frames. */
const QUIET_MS = 250;
/** From asking for a trip to its first frame the map has not moved yet, and a slow phone takes its time. */
const TAKE_OFF_MS = 400;
/** A map that will not stop does not hold back what waits for it. */
const PATIENCE_MS = 3_000;

export interface MapRest {
  /** The camera changed. */
  moved: () => void;
  /** The app sent the camera somewhere, and it takes this long to arrive. */
  sent: (durationMs: number) => void;
  /** A finger on the map ends the trip the app had started. */
  touched: () => void;
  /** Resolves once the map has stopped: at once when it already has. */
  stopped: () => Promise<void>;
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
  const msLeft = () => Math.max(changedAt + QUIET_MS, landsAt) - performance.now();
  return {
    moved: () => { changedAt = performance.now(); },
    sent: (durationMs) => { landsAt = performance.now() + TAKE_OFF_MS + durationMs; },
    touched: () => { landsAt = -Infinity; },
    stopped: async () => {
      const giveUpAt = performance.now() + PATIENCE_MS;
      for (let left = msLeft(); left > 0; left = msLeft()) {
        const patience = giveUpAt - performance.now();
        if (patience <= 0) return;
        await new Promise((resolve) => setTimeout(resolve, Math.min(left, patience)));
      }
    },
  };
}
