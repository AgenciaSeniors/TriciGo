// A read the map cannot do without, asked until it is answered (TG-8). The signal drops for
// seconds or minutes: a line, or the stops of a ride, asked for once in the middle of a cut were
// missing until the screen was left.
import { onDeviceReconnect } from '@tricigo/api';

const FIRST_MS = 3_000;
/** A route that does not exist is not told from a cut, and each ask is up to three services. */
const MOST_MS = 5 * 60_000;
/** A request that was open when the signal went may never end: from here on it is no answer. */
const OPEN_MS = 45_000;

/**
 * Asks until there is an answer, and hands it over once. `null`, a rejection and a request that does
 * not end are all "no answer": `failed` is told, and it is asked again after a wait that doubles, or
 * at once when the signal is back. In the background the phone holds the timer and fires it on the
 * way back.
 *
 * Returns what stops it. After that nothing is asked, and an answer on its way is dropped.
 */
export function askUntilAnswered<T>(ask: () => Promise<T | null>, got: (answer: T) => void, failed?: () => void): () => void {
  let stopped = false;
  let waitMs = FIRST_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last = 0;

  const read = () => {
    clearTimeout(timer);
    const mine = ++last;
    let missing = false;
    // An older request says nothing, not even with an answer: it may be from before the cut, and
    // another one is on its way.
    const old = () => stopped || mine !== last;
    const missed = () => {
      if (old() || missing) return;
      missing = true;
      clearTimeout(timer);
      timer = setTimeout(read, waitMs);
      waitMs = Math.min(waitMs * 2, MOST_MS);
      failed?.();
    };
    timer = setTimeout(missed, OPEN_MS);
    void ask().then((answer) => {
      if (answer === null) {
        missed();
      } else if (!old()) {
        stop();
        got(answer);
      }
    }, missed);
  };
  const forgetReconnect = onDeviceReconnect(() => {
    waitMs = FIRST_MS;
    read();
  });
  const stop = () => {
    stopped = true;
    clearTimeout(timer);
    forgetReconnect();
  };

  read();
  return stop;
}
