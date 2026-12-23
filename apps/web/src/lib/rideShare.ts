import { sharedByRiderKey } from '@tricigo/utils/shareRide';

// ============================================================
// Sharing a ride's tracking link on the web (TG-18, points 3 and 7).
//
// - rideShareText: what the message says, for every place that shares a ride.
// - shareOrCopy: the browser's share sheet (Web Share API) when there is one,
//   and the clipboard when there is not, as the app does with Share.share.
// - The "shared by the rider" mark, the one the app keeps in AsyncStorage
//   (apps/client/src/hooks/useRideSharedMark.ts), kept in localStorage under
//   the same key. With it, the ride screen offers "Dejar de compartir" only
//   when the rider shared the link (QA R2-06).
// ============================================================

type Translate = (key: string, values?: Record<string, unknown>) => string;

/**
 * What the message says about the ride, wherever it is shared from. Who books for someone else does not
 * travel, and a package is not "mi viaje". `passenger` is null until the server says the name.
 */
export function rideShareText(
  t: Translate,
  ride: { ride_mode?: string | null; requester_rides_along?: boolean | null } | null,
  passenger: string | null,
  url: string,
): string {
  if (ride?.ride_mode === 'cargo') return t('web:track.share_message_delivery', { url });
  const forSomeoneElse = ride?.requester_rides_along === false;
  if (!forSomeoneElse) return t('common:web.share_trip_message', { url });
  return passenger ? t('web:track.share_message_guest', { name: passenger, url }) : t('web:track.share_message_ride', { url });
}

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
  data: { title?: string; text: string; /** What the clipboard gets instead of `text`. */ copyText?: string },
  nav: ShareTarget | undefined = browserNavigator(),
): Promise<ShareOutcome> {
  if (!nav) return 'failed';
  const payload: ShareData = data.title ? { title: data.title, text: data.text } : { text: data.text };
  try {
    if (typeof nav.share === 'function' && (typeof nav.canShare !== 'function' || nav.canShare(payload))) {
      await nav.share(payload);
      return 'shared';
    }
  } catch (err) {
    // A DOMException from another realm need not be an instance of this window's Error.
    // Dismissing the sheet must never put a delivery code on the clipboard.
    if (typeof err === 'object' && err !== null && 'name' in err && err.name === 'AbortError') {
      return 'canceled';
    }
    // The browser can also deny the capability check itself. Try the fallback once.
  }
  return copyText(data.copyText ?? data.text, nav);
}

/** Put `text` on the clipboard: for a button that says that it copies. */
export async function copyText(text: string, nav: ShareTarget | undefined = browserNavigator()): Promise<ShareOutcome> {
  try {
    const clipboard = nav?.clipboard;
    if (typeof clipboard?.writeText !== 'function') return 'failed';
    await clipboard.writeText(text);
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

// ------------------------------------------------------------
// Reads of the ride that started before "Dejar de compartir" (cross-review R1-01).
//
// The ride screen reads the ride every 3 s, and a slow network can hold one of
// those reads for many seconds. A read that started before a revoke finished
// carries a link the server no longer has: the revoked one, or one this tab
// never saw if another device changed the link. Remembering only the last
// revoked link was not enough: after a second share-and-revoke cycle, a read
// held since before the first one put the first link back on screen, and
// "Compartir viaje" copied it.
//
// The rule: a read that started before the last revoke finished never changes
// the link the screen holds. Each finished revoke also clears the link the
// screen holds at that moment, so nothing read before it is left on screen.
// ------------------------------------------------------------

export interface ShareRead {
  /** True when a revoke finished after this read started: its link is stale. */
  startedBeforeRevoke(): boolean;
}

export interface ShareReadGuard {
  /** Call when a read of the ride starts. */
  start(): ShareRead;
  /** Call as soon as a revoke finished, before anything else runs. */
  revoked(): void;
}

export function createShareReadGuard(): ShareReadGuard {
  let revokes = 0;
  return {
    start() {
      const at = revokes;
      return { startedBeforeRevoke: () => at !== revokes };
    },
    revoked() {
      revokes += 1;
    },
  };
}

/**
 * The ride a read brought, with the link the screen already holds instead of
 * the read's own: for a read that started before the last revoke finished.
 * The link of another ride is never kept.
 */
export function keepShareToken<T extends { id: string; share_token?: string | null }>(held: T | null, read: T): T {
  return { ...read, share_token: held && held.id === read.id ? held.share_token ?? null : null };
}

/** The ride without its link, after a revoke finished. */
export function withoutShareToken<T extends { share_token?: string | null }>(ride: T | null): T | null {
  return ride && ride.share_token != null ? { ...ride, share_token: null } : ride;
}

/**
 * How long to wait before asking for the trusted contacts again after a
 * failure (cross-review R1-02): 3 s, then doubling, at most a minute. The page
 * also asks again at once when the connection or the tab comes back.
 */
export function contactsRetryDelayMs(failures: number): number {
  return Math.min(3_000 * 2 ** Math.max(0, failures - 1), 60_000);
}
