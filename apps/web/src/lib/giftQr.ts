/**
 * The gift code inside a scanned QR (TG-18, point 5).
 *
 * The rider app's QR encodes `tricigo://gift/<code>` (the driver app,
 * `tricigo-driver://gift/<code>`); the web's encodes
 * `https://tricigo.com/gift/<code>`. A plain code is accepted too, so a QR
 * made by hand still works. Anything else (another site, a Wi-Fi QR, a
 * payment QR) is not a TriciGo gift and returns null, so the scanner can say
 * so and keep reading instead of sending a lookup that can only fail.
 *
 * The code itself must look like what `find_user_by_gift_code` accepts
 * (`giftCodeSchema` in @tricigo/api: 6 to 16 letters or digits). The server
 * compares it upper-cased, so it is returned upper-cased, like the code typed
 * into the web's gift page.
 */

const CODE = /^[A-Za-z0-9]{6,16}$/;

const APP_LINK = /^(?:tricigo|tricigo-driver):\/\/gift\/([^/?#]+)\/?(?:[?#].*)?$/i;

const WEB_HOSTS = new Set(['tricigo.com', 'www.tricigo.com']);

function asCode(candidate: string | undefined): string | null {
  if (!candidate) return null;
  let decoded = candidate;
  try {
    decoded = decodeURIComponent(candidate);
  } catch {
    return null;
  }
  return CODE.test(decoded) ? decoded.toUpperCase() : null;
}

export function giftCodeFromQr(raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;

  if (CODE.test(text)) return text.toUpperCase();

  const app = APP_LINK.exec(text);
  if (app) return asCode(app[1]);

  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || !WEB_HOSTS.has(url.hostname.toLowerCase())) return null;
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts.length !== 2 || parts[0] !== 'gift') return null;
  return asCode(parts[1]);
}
