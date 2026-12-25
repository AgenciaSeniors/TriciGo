/**
 * The admin panel page a staff support push opens when tapped.
 *
 * Support alerts (`_support_send`, 00628/00683) reach operators and admins on whatever TriciGo app
 * they have installed, and carry `data.url` = the ride's assist page. Without this the rider and
 * driver apps treated them as plain `system` pushes and opened their own home, so the operator had
 * to wait for the e-mail to get to the ride.
 *
 * The new-ticket alert (`_support_ticket_staff_alert`, 00732) carries the support page with the
 * ticket open instead: `https://admin.tricigo.com/support?ticket=<uuid>`.
 *
 * The new-dispute alert (`_ride_dispute_opened`, 00856) carries the disputes page with the dispute
 * open: `https://admin.tricigo.com/disputes?dispute=<uuid>`.
 *
 * Only those three pages are accepted, matched as whole strings: an `https://admin.tricigo.com` URL
 * with any other host, path, query or fragment is ignored. React Native's `URL` does not implement
 * `host`/`pathname`, so the check is a regex on the full string.
 */
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const ASSIST_PAGE = new RegExp(`^https://admin\\.tricigo\\.com/rides/${UUID}/assist$`, 'i');
const TICKET_PAGE = new RegExp(`^https://admin\\.tricigo\\.com/support\\?ticket=${UUID}$`, 'i');
const DISPUTE_PAGE = new RegExp(`^https://admin\\.tricigo\\.com/disputes\\?dispute=${UUID}$`, 'i');

export function supportPanelLink(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const { event, url } = data as Record<string, unknown>;
  if (typeof event !== 'string' || !event.startsWith('support_')) return null;
  if (typeof url !== 'string' || ![ASSIST_PAGE, TICKET_PAGE, DISPUTE_PAGE].some((page) => page.test(url))) return null;
  return url;
}
