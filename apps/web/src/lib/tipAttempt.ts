// A tip whose answer was lost (TG-18). `add_tip` adds to the tip the ride already has, so sending it
// again can charge it twice, and a ride that shows no tip yet proves nothing: the first one may still be
// on its way. Until the server says yes or no, this browser remembers that one was sent.

const key = (rideId: string) => `tricigo_tip_sent:${rideId}`;
/** Where the browser keeps nothing (private mode), at least while the page is open. */
const inMemory = new Set<string>();

/** Before it is sent: the page can be closed before the answer. */
export function rememberTipSent(rideId: string): void {
  try { window.localStorage.setItem(key(rideId), '1'); } catch { inMemory.add(rideId); }
}

/** The server answered. */
export function forgetTipSent(rideId: string): void {
  inMemory.delete(rideId);
  try { window.localStorage.removeItem(key(rideId)); } catch { /* it was only in memory */ }
}

/** A tip of this ride went out from this browser and nobody knows how it ended. */
export function isTipUnanswered(rideId: string): boolean {
  try {
    return inMemory.has(rideId) || window.localStorage.getItem(key(rideId)) === '1';
  } catch {
    return inMemory.has(rideId);
  }
}

/**
 * Whether the error is the server saying that it did not take the tip. An error of the database undoes
 * all of it, except the ones that say that the connection went away: those do not know how it ended
 * (classes 08 and 57P, and 40003). PGRST1 to PGRST3 stop before running anything, and so do 000, 002 and
 * 003: PostgREST got no connection to the database. 001 lost the one it had. A lost network, our timeout
 * and a gateway that got tired carry no code.
 */
export function tipWasRefused(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  if (typeof code !== 'string') return false;
  return /^PGRST(00[023]|[1-3])/.test(code) || (/^[0-9A-Z]{5}$/.test(code) && !/^(08|57P|40003)/.test(code));
}
