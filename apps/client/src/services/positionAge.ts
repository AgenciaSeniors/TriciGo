// ============================================================
// How old the driver's position is, without trusting the clock of the driver's phone (R9-04).
//
// get_driver_position dates a ride's point with the driver's phone, and many phones in Cuba
// run an hour ahead. Once the last point is a minute old by that date, it answers with the
// driver's last heartbeat. So neither a date nor a new date says that something just arrived.
//
// What counts is the last moment the server is known to have heard from the driver. Only two
// things prove one, and neither reads the driver's clock:
//   1. The server's word: when it got that point of the ride (received_at, 00659). Asked again
//      until it answers.
//   2. Two changes in the answer. With nothing new from the driver the answer can change only
//      once, from the last point to the heartbeat. Two changes mean something arrived after
//      the poll before the first one was sent.
//
// Without proof the age is unknown, and unknown is never recent: a failed read cannot make an
// old position look live.
// ============================================================

/**
 * A moment on this phone, on two clocks. The steady one ignores a clock set by hand but can
 * stop while the phone sleeps; the wall clock is the other way round. The longer of the two
 * times since a moment never makes it look more recent than it is.
 */
export interface Moment {
  steady: number;
  wall: number;
}

export const momentAgo = (ms = 0): Moment => ({ steady: performance.now() - ms, wall: Date.now() - ms });
const msSince = (m: Moment): number => Math.max(performance.now() - m.steady, Date.now() - m.wall);

/** A driver who sends every few seconds proves it with the changes: the server is not asked. */
const ASK_AFTER_MS = 20_000;
const ASK_TIMEOUT_MS = 3_000;
const MAX_WAIT_MS = 15_000;
// serverNowMs() leaves up to 30 s of difference uncorrected. A time further ahead than this is
// not the server's.
const CLOCK_SLACK_MS = 45_000;

export interface RidePoint {
  recorded_at: string;
  received_at: string | null;
}

/**
 * How long ago the server got the sample, given the ride's last point dated no later than it.
 * Null when that cannot tell; throws when this phone does not know the server's time yet.
 */
function ageFromPoint(sample: string, point: RidePoint | null, serverNowMs: number): number | null {
  // With no such point the sample can be one of the driver's previous ride, dated by the phone.
  if (!point) return null;
  // An earlier point: the sample is none of the ride's, so it is the heartbeat, dated by the
  // server. (One of the previous ride would be dated before this ride's points.)
  const isThePoint = point.recorded_at === sample;
  const at = isThePoint ? point.received_at : sample;
  if (at == null) return null;
  const ageMs = serverNowMs - new Date(at).getTime();
  if (ageMs >= -CLOCK_SLACK_MS) return Math.max(0, ageMs);
  if (isThePoint) throw new Error('server time not known yet');
  return null;
}

/**
 * @param readPoint The ride's last point dated no later than the sample, or null. Throws when
 *   there was no answer, and it is read again.
 */
export function createPositionAge(readPoint: (sample: string) => Promise<RidePoint | null>, serverNowMs: () => number) {
  let sample: string | null = null;
  // The server said all it can about the current sample.
  let settled = true;
  let heard: Moment | null = null;
  let lastPollSent: Moment | null = null;
  let pollBeforeLastChange: Moment | null = null;

  let asking = false;
  let tried = false;
  let failures = 0;
  let lastTry: Moment | null = null;

  const hear = (m: Moment) => {
    if (!heard || msSince(m) < msSince(heard)) heard = m;
  };

  const shouldAsk = () => {
    if (asking || settled || sample == null) return false;
    if (heard && msSince(heard) <= ASK_AFTER_MS) return false;
    const wait = failures === 0 ? 0 : Math.min(1_000 * 2 ** (failures - 1), MAX_WAIT_MS);
    return !lastTry || msSince(lastTry) >= wait;
  };

  return {
    /** get_driver_position answered a poll sent at `sentAt` with the sample of this date. */
    answered(recordedAt: string | null, sentAt: Moment): void {
      if (recordedAt !== sample || !lastPollSent) {
        if (lastPollSent) {
          if (pollBeforeLastChange) hear(pollBeforeLastChange);
          pollBeforeLastChange = lastPollSent;
        }
        sample = recordedAt;
        settled = recordedAt == null;
      }
      lastPollSent = sentAt;
    },

    /** Asks the server about the sample if its age needs it. True when it did. */
    async ask(): Promise<boolean> {
      if (!shouldAsk()) return false;
      const about = sample!;
      asking = true;
      lastTry = momentAgo();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const point = await Promise.race([
          readPoint(about),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('timeout')), ASK_TIMEOUT_MS);
          }),
        ]);
        const ageMs = ageFromPoint(about, point, serverNowMs());
        failures = 0;
        if (ageMs != null) hear(momentAgo(ageMs));
        if (about === sample) settled = true;
      } catch {
        failures += 1;
      } finally {
        clearTimeout(timer);
        asking = false;
        tried = true;
      }
      return true;
    },

    /** Time since the server last heard from the driver, or null when it is not known. */
    ageMs: (): number | null => (heard ? msSince(heard) : null),

    /** False on opening the ride, until there is proof or the server was asked once. */
    hasAnswer: (): boolean => heard != null || tried || (settled && lastPollSent != null),
  };
}
