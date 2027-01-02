// A page that knows that a ride of this person is over says so here, and the notice under the header
// (ActiveRideBanner) looks again at once. Without it, "Tienes un envío en curso" stayed for 20 seconds
// over a shipment that had just been canceled.

const CHANGED = 'tricigo:active-ride';

export const activeRideChanged = (): void => { window.dispatchEvent(new Event(CHANGED)); };

/** Returns what stops it. */
export function onActiveRideChanged(look: () => void): () => void {
  window.addEventListener(CHANGED, look);
  return () => window.removeEventListener(CHANGED, look);
}
