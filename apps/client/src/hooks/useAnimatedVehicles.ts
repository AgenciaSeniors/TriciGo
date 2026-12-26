import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { stepVehicles, type AnimatedVehicle, type VehicleAnimState, type VehicleTarget } from '@tricigo/utils';

/** Matches the 1 Hz cadence the demo preview moves vehicles at; real polls
 *  are slower, and a slide that finishes early just sits still. */
const MOVE_MS = 1000;
const FADE_MS = 400;
/** The list is asked every 15 s, and nobody drives further in between: more is a list from before the app went to the background. */
const MAX_SLIDE_M = 1_000;
/** ~30 FPS. Matches the ant-march loop already running in this component. */
const FRAME_MS = 33;

const EMPTY: AnimatedVehicle[] = [];

/**
 * Smooth positions for every nearby vehicle, driven by a single animation
 * loop. `useAnimatedCoordinate` can't do this job — it's a hook, so it
 * can't be called once per vehicle in a list that changes size.
 *
 * Pauses with the app: nobody is watching vehicles glide while backgrounded.
 * `still` (reduce motion) puts each one in its place at once.
 */
export function useAnimatedVehicles(targets: VehicleTarget[] | null | undefined, still: boolean): AnimatedVehicle[] {
  const [rendered, setRendered] = useState<AnimatedVehicle[]>(EMPTY);
  const stateRef = useRef<Map<string, VehicleAnimState>>(new Map());
  const targetsRef = useRef<VehicleTarget[]>([]);
  const wasEmptyRef = useRef(true);
  targetsRef.current = targets ?? [];
  const stillRef = useRef(still);
  stillRef.current = still;

  // Only run the loop where there is something to animate. RideMapView
  // mounts on five screens and just two ever pass vehicles, and Expo Router
  // keeps a tab mounted underneath a pushed screen — so an unconditional
  // loop would wake the JS thread every frame, twice over, to compute
  // nothing. Re-arms as soon as vehicles appear.
  const hasWork = (targets?.length ?? 0) > 0;

  useEffect(() => {
    if (!hasWork && stateRef.current.size === 0) return;

    let rafId: number | null = null;
    let lastFrame = 0;

    const frame = (now: number) => {
      if (now - lastFrame >= FRAME_MS) {
        lastFrame = now;
        const { next, rendered: out } = stepVehicles(
          stateRef.current,
          targetsRef.current,
          now,
          { moveMs: stillRef.current ? 0 : MOVE_MS, fadeMs: stillRef.current ? 0 : FADE_MS, maxSlideM: MAX_SLIDE_M },
        );
        stateRef.current = next;
        // With nothing left to animate, hand back the SAME empty array and
        // stop: the last departing vehicle has finished fading out.
        if (out.length === 0) {
          if (!wasEmptyRef.current) {
            wasEmptyRef.current = true;
            setRendered(EMPTY);
          }
          if (targetsRef.current.length === 0) {
            stop();
            return;
          }
        } else {
          wasEmptyRef.current = false;
          setRendered(out);
        }
      }
      rafId = requestAnimationFrame(frame);
    };

    const start = () => { if (rafId === null) rafId = requestAnimationFrame(frame); };
    function stop() {
      if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
    }

    if (AppState.currentState === 'active') start();
    const sub = AppState.addEventListener('change', (s) => (s === 'active' ? start() : stop()));
    return () => { sub.remove(); stop(); };
  }, [hasWork]);

  return rendered;
}
