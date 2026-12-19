/**
 * The one rule for the driver home's async reads (TG-110 m3 B2): an answer is applied only if it
 * belongs to the newest read, started by an effect that is still running.
 *
 * A change of account, of profile or of trip ends the effect that started a read; its answer can
 * still arrive later. Filtering the answer by the profile it was read for is not enough: a late
 * answer of A replaced B's figures in state, and the filter then showed B nothing. With this gate
 * the stale answer never reaches the state, and an older read of the same profile never
 * overwrites a newer one either.
 *
 *   const gate = useRef(latestRead()).current;
 *   useEffect(() => {
 *     const read = async () => { const ticket = gate.begin(); const data = await ...;
 *       if (!gate.isCurrent(ticket)) return; setState(data); };
 *     ...
 *     return () => gate.end();
 *   }, [...]);
 */
export interface LatestRead {
  /** A ticket for a read that starts now; every earlier ticket stops being current. */
  begin(): number;
  /** Whether the read with this ticket may still write its answer. */
  isCurrent(ticket: number): boolean;
  /** The effect ended: no read started before now may write. */
  end(): void;
}

export function latestRead(): LatestRead {
  let current = 0;
  return {
    begin: () => ++current,
    isCurrent: (ticket) => ticket === current,
    end: () => { current += 1; },
  };
}
