import { configureMotion, startMotion } from './motionStore';
import type { MotionDevice } from './level';

interface MotionStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<unknown>;
}

const KEY = '@tricigo/motion_slow_openings';

/**
 * Starts the motion base of an app and remembers whether its openings stutter:
 * two in a row lower the phone one level from the next start. One is not
 * enough, the first opening after an install or an update is always slower.
 * A new version of the app starts from zero.
 *
 * @returns what to call with the result of this opening
 */
export function bootMotion(options: { device: MotionDevice; version: string; storage: MotionStorage }): (slow: boolean) => void {
  const { device, version, storage } = options;
  configureMotion({ device });
  startMotion();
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
        const next = slow ? count + 1 : 0;
        return next === count ? undefined : storage.setItem(KEY, JSON.stringify({ version, count: next }));
      })
      .catch(() => {});
  };
}
