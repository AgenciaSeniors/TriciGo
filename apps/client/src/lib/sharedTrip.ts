import { sharedByRiderKey } from '@tricigo/utils/shareRide';

// isTripShared and sharedByRiderKey live in @tricigo/utils, shared with the web
// (TG-18, point 7). Re-exported so the app's imports stay as they were.
export { isTripShared, sharedByRiderKey } from '@tricigo/utils/shareRide';

export interface ShareRideLinkDeps {
  /** `Share.share` of React Native. */
  share: (content: { message: string; url?: string }) => Promise<{ action: string }>;
  /** `Share.sharedAction`. */
  sharedAction: string;
  /** Persist the mark (AsyncStorage). A failure only loses it on the next open. */
  remember: (key: string) => Promise<unknown>;
  /** Show the ride as shared now. Runs after `remember` settled. */
  markShared: () => void;
}

/**
 * Open the share sheet and, when the system reports it as shared, mark this
 * ride as shared by the rider. Every button that sends the tracking link goes
 * through here: the delivery "link + code" button sent it without the mark,
 * which hid "Dejar de compartir" (cross-review fix-qa-round6-v2, R1-01).
 *
 * On Android, React Native resolves `sharedAction` as soon as the chooser opens
 * (ShareModule.kt), so a cancelled chooser also counts: there is no signal for
 * it. "Dejar de compartir" stays available (R2-06). Rejections of `share` (iOS
 * cancel, no app) reach the caller.
 */
export async function shareRideLink(
  rideId: string,
  content: { message: string; url?: string },
  deps: ShareRideLinkDeps,
): Promise<boolean> {
  const result = await deps.share(content);
  if (result.action !== deps.sharedAction) return false;
  // Store first: a read of the mark that starts after markShared must see it
  // (cross-review fix-qa-round6-v2, round 2).
  try {
    await deps.remember(sharedByRiderKey(rideId));
  } catch {
    /* the mark only lives on screen */
  }
  deps.markShared();
  return true;
}
