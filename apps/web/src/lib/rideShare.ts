import { sharedByRiderKey } from '@tricigo/utils/shareRide';

// ============================================================
// Sharing a ride's tracking link on the web (TG-18, points 3 and 7).
//
// - shareOrCopy: the browser's share sheet (Web Share API) when there is one,
//   and the clipboard when there is not, as the app does with Share.share.
// - The "shared by the rider" mark, the one the app keeps in AsyncStorage
//   (apps/client/src/hooks/useRideSharedMark.ts), kept in localStorage under
//   the same key. With it, the ride screen offers "Dejar de compartir" only
//   when the rider shared the link (QA R2-06).
// ============================================================

/** What happened when the rider asked to share. */
export type ShareOutcome = 'shared' | 'copied' | 'canceled' | 'failed';

export interface ShareTarget {
  share?: (data: ShareData) => Promise<void>;
  canShare?: (data?: ShareData) => boolean;
  clipboard?: { writeText(text: string): Promise<void> };
}

function browserNavigator(): ShareTarget | undefined {
  return typeof navigator === 'undefined' ? undefined : (navigator as ShareTarget);
}

/**
 * Open the share sheet with `text`, or copy `text` when the browser has no
 * share sheet (desktop Firefox) or refuses it. A sheet the rider closed is
 * `canceled`: nothing was sent, so nothing is copied either.
 */
export async function shareOrCopy(
  data: { title?: string; text: string },
  nav: ShareTarget | undefined = browserNavigator(),
): Promise<ShareOutcome> {
  if (!nav) return 'failed';
  const payload: ShareData = data.title ? { title: data.title, text: data.text } : { text: data.text };
  if (typeof nav.share === 'function' && (typeof nav.canShare !== 'function' || nav.canShare(payload))) {
    try {
      await nav.share(payload);
      return 'shared';
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return 'canceled';
      // NotAllowedError and the like: the sheet did not open. Copy instead.
    }
  }
  if (typeof nav.clipboard?.writeText !== 'function') return 'failed';
  try {
    await nav.clipboard.writeText(data.text);
    return 'copied';
  } catch {
    return 'failed';
  }
}

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Remember that the rider shared this ride's link. A failure only loses the mark. */
export function rememberRideShared(rideId: string): void {
  try {
    storage()?.setItem(sharedByRiderKey(rideId), '1');
  } catch {
    /* private mode or full storage: the mark only lives on screen */
  }
}

/** Forget the mark, after "Dejar de compartir". */
export function forgetRideShared(rideId: string): void {
  try {
    storage()?.removeItem(sharedByRiderKey(rideId));
  } catch {
    /* nothing stored */
  }
}

/** Whether the rider shared this ride's link from this browser. */
export function wasRideSharedByRider(rideId: string): boolean {
  try {
    return storage()?.getItem(sharedByRiderKey(rideId)) === '1';
  } catch {
    return false;
  }
}
