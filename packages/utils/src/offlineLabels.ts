// ============================================================
// TriciGo — Offline Action Labels
// The offline banner of both apps names each queued action and how long ago it
// was queued. These helpers give it a key and numbers; the banner translates
// them (common:offline_banner.*). They used to return Spanish or English text,
// which showed in Spanish inside the English and Portuguese banner.
// ============================================================

const ACTION_LABELS: Record<string, { key: string; es: string; icon: string }> = {
  'ride.cancel': { key: 'offline_banner.action_ride_cancel', es: 'Cancelar viaje', icon: 'close-circle-outline' },
  'ride.complete': { key: 'offline_banner.action_ride_complete', es: 'Finalizar viaje', icon: 'checkmark-circle-outline' },
  'review.submit': { key: 'offline_banner.action_review_submit', es: 'Enviar reseña', icon: 'star-outline' },
  'incident.sos': { key: 'offline_banner.action_sos', es: 'Reporte de emergencia', icon: 'warning-outline' },
  'support.createTicket': { key: 'offline_banner.action_support_ticket', es: 'Ticket de soporte', icon: 'chatbubble-outline' },
  'location.flush': { key: 'offline_banner.action_location_flush', es: 'Sincronizar GPS', icon: 'navigate-outline' },
};

/** The common-namespace key of an offline queue action and its Spanish, or null for an action not listed. */
export function getOfflineActionKey(action: string): { key: string; defaultLabel: string } | null {
  const entry = ACTION_LABELS[action];
  return entry ? { key: entry.key, defaultLabel: entry.es } : null;
}

/** The common-namespace key that says an action could not be sent (TG-334). */
export function getOfflineUnsentKey(action: string): string {
  if (action === 'review.submit') return 'offline_banner.unsent_review';
  if (action === 'support.createTicket') return 'offline_banner.unsent_ticket';
  return 'offline_banner.unsent_other';
}

/**
 * Get icon name for an offline queue action.
 */
export function getOfflineActionIcon(action: string): string {
  return ACTION_LABELS[action]?.icon ?? 'sync-outline';
}

/**
 * How long ago something happened, in whole units, for a translated text.
 * A time in the future (a phone clock ahead) counts as now.
 */
export function timeAgoUnits(timestampMs: number, now: number = Date.now()): { unit: 'now' | 'minutes' | 'hours'; count: number } {
  const diffMin = Math.floor((now - timestampMs) / 60_000);
  if (diffMin < 1) return { unit: 'now', count: 0 };
  if (diffMin < 60) return { unit: 'minutes', count: diffMin };
  return { unit: 'hours', count: Math.floor(diffMin / 60) };
}
