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
  /**
   * The text the reply sends. The other person is in Cuba and reads Spanish,
   * so it is the same whatever the sender's language (TG-158). The chip shows
   * the translated `chat.quick_<key>` label instead.
   */
  message: string;
}

export const QUICK_REPLIES: QuickReply[] = [
  { key: 'arriving', icon: 'car-outline', roles: ['driver'], beforePickup: true, message: 'Estoy llegando' },
  { key: 'at_door', icon: 'location', roles: ['driver'], beforePickup: true, message: 'Estoy en la puerta' },
  { key: 'five_more_min', icon: 'time-outline', roles: ['driver', 'rider'], beforePickup: true, message: '5 minutos más' },
  { key: 'on_my_way', icon: 'walk-outline', roles: ['rider'], beforePickup: true, message: 'Ya salgo' },
  { key: 'wait_please', icon: 'hand-left-outline', roles: ['rider'], beforePickup: true, message: 'Espera un momento' },
  { key: 'thank_you', icon: 'heart-outline', roles: ['driver', 'rider'], message: '¡Gracias!' },
];

/** Ride statuses before the pickup, when "Ya salgo" or "Estoy llegando" still make sense. */
const BEFORE_PICKUP = new Set(['searching', 'accepted', 'driver_en_route', 'arrived_at_pickup']);

/**
 * Returns quick-reply presets filtered by role and, when the chat knows it,
 * by the ride's status: once the ride is past the pickup (in progress, at the
 * destination, or closed) the before-pickup replies are dropped (QA R8-08).
 * Without a status every reply of the role is returned.
 */
export function getQuickRepliesForRole(role: 'rider' | 'driver', status?: string | null): QuickReply[] {
  const pastPickup = status != null && !BEFORE_PICKUP.has(status);
  return QUICK_REPLIES.filter((qr) => qr.roles.includes(role) && !(pastPickup && qr.beforePickup));
}
