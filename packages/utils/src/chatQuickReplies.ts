/**
 * Quick-reply presets for ride chat.
 * Each preset has an i18n key suffix, Ionicons icon name, and allowed roles.
 */

export interface QuickReply {
  /** Suffix appended to `chat.quick_` for the i18n key */
  key: string;
  /** Ionicons icon name */
  icon: string;
  /** Roles that can see this quick reply */
  roles: ('rider' | 'driver')[];
  /** Only makes sense before the pickup ("Ya salgo", "Estoy en la puerta"). */
  beforePickup?: boolean;
}

export const QUICK_REPLIES: QuickReply[] = [
  { key: 'arriving', icon: 'car-outline', roles: ['driver'], beforePickup: true },
  { key: 'at_door', icon: 'location', roles: ['driver'], beforePickup: true },
  { key: 'five_more_min', icon: 'time-outline', roles: ['driver', 'rider'], beforePickup: true },
  { key: 'on_my_way', icon: 'walk-outline', roles: ['rider'], beforePickup: true },
  { key: 'wait_please', icon: 'hand-left-outline', roles: ['rider'], beforePickup: true },
  { key: 'thank_you', icon: 'heart-outline', roles: ['driver', 'rider'] },
];

/** Ride statuses after the pickup: the passenger is already in the vehicle. */
const AFTER_PICKUP = new Set(['in_progress', 'arrived_at_destination']);

/**
 * Returns quick-reply presets filtered by role and, when the chat knows it,
 * by the ride's status: after the pickup the before-pickup replies are
 * dropped (QA R8-08). Without a status every reply of the role is returned.
 */
export function getQuickRepliesForRole(role: 'rider' | 'driver', status?: string | null): QuickReply[] {
  const started = status != null && AFTER_PICKUP.has(status);
  return QUICK_REPLIES.filter((qr) => qr.roles.includes(role) && !(started && qr.beforePickup));
}
