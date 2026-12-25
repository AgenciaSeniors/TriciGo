import { configureMotion, startMotion } from './motionStore';
import { readFirstOpening } from './firstOpening';
import { openingStarts } from './openingCover';
import { SLOW_OPENINGS_TO_LOWER, type MotionDevice } from './level';

interface MotionStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<unknown>;
}

const KEY = '@tricigo/motion_slow_openings';

/**
 * Starts the motion base of an app and remembers whether its openings stutter:
 * two in a row lower the phone one level from the next start, for as long as
 * this version of the app lasts. One is not enough, the first opening after an
 * install or an update is always slower. A new version starts from zero.
 *
 * @returns what to call with the result of this opening
 */
export function bootMotion(options: { device: MotionDevice; version: string; storage: MotionStorage }): (slow: boolean) => void {
  const { device, version, storage } = options;
  // Before the first render: a field that mounts under the opening has to know.
  openingStarts();
  configureMotion({ device });
  startMotion();
  readFirstOpening(storage);
  const previous = storage.getItem(KEY)
    .then((raw) => {
      const saved = raw ? (JSON.parse(raw) as { version?: string; count?: number }) : null;
      return saved?.version === version && typeof saved.count === 'number' ? saved.count : 0;
    })
    .catch(() => 0);
  void previous.then((slowOpenings) => configureMotion({ slowOpenings }));

  return (slow) => {
    void previous
      .then((count) => {
        // Once lowered it stays: an opening with less to move runs smoothly, and
        // going back up would make it stutter again every few starts.
        const next = count >= SLOW_OPENINGS_TO_LOWER ? count : slow ? count + 1 : 0;
        return next === count ? undefined : storage.setItem(KEY, JSON.stringify({ version, count: next }));
      })
      .catch(() => {});
  };
}
