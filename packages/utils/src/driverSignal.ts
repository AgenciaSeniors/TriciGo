/**
 * A driver counts as online only while the app gives signs of life: is_online stays true for 10 to
 * 15 minutes after the app dies, until the auto-offline cron runs. Same 3 minutes as the server:
 * get_admin_dashboard_metrics (00737), direct assignment (00628) and Moto Deportiva (00679).
 */
export const DRIVER_SIGNAL_MAX_AGE_MS = 3 * 60_000;

export function hasRecentSignal(lastHeartbeatAt: string | null | undefined, nowMs: number = Date.now()): boolean {
  if (!lastHeartbeatAt) return false;
  const at = Date.parse(lastHeartbeatAt);
  return Number.isFinite(at) && at >= nowMs - DRIVER_SIGNAL_MAX_AGE_MS;
}
