/**
 * Tells the waiting-rides banner (AdminShell) that an action on this page may have taken a ride off
 * its list: without it, an assigned or canceled ride stayed in the banner until the next poll.
 */
const EVENT = 'tricigo:support-rides-changed';

export function notifySupportRidesChanged(): void {
  window.dispatchEvent(new Event(EVENT));
}

export function onSupportRidesChanged(listener: () => void): () => void {
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}
