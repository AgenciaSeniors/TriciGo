/**
 * Whether the active ride screen says "Viaje compartido".
 *
 * The server creates the tracking link on every accepted ride, for the trusted
 * contacts' SMS. The screen used to say "Viaje compartido · Dejar de compartir"
 * whenever that link existed, so a rider with no trusted contacts who shared
 * nothing was told the ride was shared (QA R2-06). It is shared when the rider
 * shared the link from this ride, or has trusted contacts who get it
 * automatically.
 */
export function isTripShared(input: {
  shareToken: string | null | undefined;
  sharedByRider: boolean;
  autoShareContacts: number;
}): boolean {
  if (!input.shareToken) return false;
  return input.sharedByRider || input.autoShareContacts > 0;
}

/** AsyncStorage key that remembers the rider shared this ride's link. */
export function sharedByRiderKey(rideId: string): string {
  return `tricigo_ride_shared:${rideId}`;
}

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
