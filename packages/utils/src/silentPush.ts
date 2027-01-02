/**
 * Pushes that exist only to wake a background task and must never be shown.
 *
 * send-push sends two data-only, high-priority messages with no title or body: the ride offer
 * launch that opens the driver app (ride_offer_launch) and the keepalive nudge that wakes it when
 * the phone stopped it (driver_keepalive, 00694). With the app open they still reach the foreground
 * notification handler, and presenting them drops an EMPTY notification in the tray. They can reach
 * the passenger app too when the same account uses both apps (user_devices does not say which app
 * a token belongs to). Any message with no title and no body is treated the same way, so a new
 * data-only type is hidden without touching this list.
 */

const SILENT_TYPES: ReadonlySet<string> = new Set(['ride_offer_launch', 'driver_keepalive']);

export interface PushContentLike {
  title?: string | null;
  body?: string | null;
  data?: Record<string, unknown> | null;
}

export function isSilentPush(content: PushContentLike): boolean {
  const type = content.data?.type;
  if (typeof type === 'string' && SILENT_TYPES.has(type)) return true;
  return !content.title?.trim() && !content.body?.trim();
}
