import { useEffect, useRef, useState } from 'react';
import { glideTo, type VehicleShown, type VehicleTrack } from '@/lib/vehicleTrack';

/** ~30 a second: a vehicle that moves some points per second needs no more. */
const FRAME_MS = 33;
/** As long as the positions are apart, so it does not stop and start; within reason when they are late. */
const GLIDE_MS = { min: 800, max: 4_000 } as const;

/**
 * The vehicle between two positions, about 30 times a second while it moves and not at all
 * while it waits. `still` (reduce motion) puts it in its place at once.
 *
 * It restarts from where the vehicle is drawn, so a position that arrives in the middle of a
 * glide bends it instead of cutting it. The phone stops animation frames in the background:
 * back on the screen the time has passed and the vehicle is where it should be.
 */
export function useVehicleGlide(track: VehicleTrack | null, still: boolean): VehicleShown | null {
  const [shown, setShown] = useState<VehicleShown | null>(track);
  // Its `at` is read when the next one comes: while the vehicle waits the track is the same object, and its time goes on.
  const last = useRef<{ shown: VehicleShown; track: VehicleTrack } | null>(track && { shown: track, track });

  useEffect(() => {
    if (!track) {
      last.current = null;
      setShown(null);
      return;
    }
    const from = last.current;
    const glide = from && !still ? glideTo(from.shown, track) : null;
    if (!from || !glide) {
      last.current = { shown: track, track };
      setShown(track);
      return;
    }

    const duration = Math.min(GLIDE_MS.max, Math.max(GLIDE_MS.min, track.at - from.track.at));
    from.track = track;
    const start = Date.now();
    let drawnAt = 0;
    let frame: number;
    const step = () => {
      const now = Date.now();
      // The phone's clock can go back; the vehicle does not.
      const t = Math.min(1, Math.max(0, now - start) / duration);
      if (t === 1 || now - drawnAt >= FRAME_MS || now < drawnAt) {
        drawnAt = now;
        from.shown = t === 1 ? track : glide(t);
        setShown(from.shown);
      }
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [track, still]);

  // The first position is on the map in the same render that brings it.
  return track ? shown ?? track : null;
}
