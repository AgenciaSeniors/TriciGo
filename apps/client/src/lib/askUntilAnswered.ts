// A read the map cannot do without, asked until it is answered (TG-8). The signal drops for
// seconds or minutes: a line, or the stops of a ride, asked for once in the middle of a cut were
// missing until the screen was left.
import { onDeviceReconnect } from '@tricigo/api';

const FIRST_MS = 3_000;
const MOST_MS = 30_000;

/**
 * Asks until there is an answer, and hands it over once. `null` and a rejection are both "no
 * answer": `failed` is told, and it is asked again after a wait that doubles, or as soon as the
 * signal is back. In the background the phone holds the timer and fires it on the way back.
 *
 * Returns what stops it. After that nothing is asked, and an answer on its way is dropped.
 */
export function askUntilAnswered<T>(ask: () => Promise<T | null>, got: (answer: T) => void, failed?: () => void): () => void {
  let stopped = false;
  let waitMs = FIRST_MS;
  let waiting: ReturnType<typeof setTimeout> | null = null;

  const read = () => {
    waiting = null;
    void ask().catch(() => null).then((answer) => {
      if (stopped) return;
      if (answer !== null) {
        stop();
        got(answer);
        return;
      }
      waiting = setTimeout(read, waitMs);
      waitMs = Math.min(waitMs * 2, MOST_MS);
      failed?.();
    });
  };
  const forgetReconnect = onDeviceReconnect(() => {
    if (waiting === null) return;
    clearTimeout(waiting);
    waitMs = FIRST_MS;
    read();
  });
  const stop = () => {
    stopped = true;
    if (waiting !== null) clearTimeout(waiting);
    forgetReconnect();
  };

  read();
  return stop;
}
