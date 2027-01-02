/**
 * Leaves the page with a full page load, replacing the current history entry.
 *
 * The gift QR scanner uses it to go back to the gift page: a client-side
 * navigation would keep the scanner's document, the only one where
 * Permissions-Policy allows the camera (next.config.ts). Its own module so a
 * screen test can replace it: jsdom does not navigate.
 */
export function hardNavigate(url: string): void {
  window.location.replace(url);
}
