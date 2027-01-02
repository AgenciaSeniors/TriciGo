import { deviceService } from '@tricigo/api';

const DEVICE_ID_KEY = 'tricigo_device_id';

/** Stable per-browser install id (persisted in localStorage). */
export function getWebDeviceId(): string {
  if (typeof window === 'undefined') return 'web-ssr';
  let id = localStorage.getItem(DEVICE_ID_KEY);
  if (!id) {
    id = typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `web-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    try { localStorage.setItem(DEVICE_ID_KEY, id); } catch { /* private mode */ }
  }
  return id;
}

/** Browser and system read from a user agent; null where it does not say. */
export function describeUserAgent(ua: string | null | undefined): { browser: string | null; system: string | null } {
  const text = ua ?? '';
  // Order matters: Edge and Opera also say Chrome, Chrome also says Safari.
  const browser = /Edg(e|A|iOS)?\//.test(text) ? 'Edge'
    : /OPR\//.test(text) ? 'Opera'
    : /SamsungBrowser\//.test(text) ? 'Samsung Internet'
    : /Firefox\/|FxiOS\//.test(text) ? 'Firefox'
    : /Chrome\/|CriOS\//.test(text) ? 'Chrome'
    : /Safari\//.test(text) ? 'Safari'
    : null;
  const system = /iPhone/.test(text) ? 'iPhone'
    : /iPad/.test(text) ? 'iPad'
    : /Android/.test(text) ? 'Android'
    : /Windows/.test(text) ? 'Windows'
    : /Mac OS X|Macintosh/.test(text) ? 'Mac'
    : /Linux/.test(text) ? 'Linux'
    : null;
  return { browser, system };
}

/**
 * Register this browser against the logged-in user for new-device login
 * detection (parity con deviceService.registerLoginDevice móvil). Fire-and-
 * forget — a failure must never block login, so callers don't await.
 */
export function registerWebLoginDevice(): void {
  try {
    deviceService.registerLoginDevice({
      device_id: getWebDeviceId(),
      platform: 'web',
      model: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 120) : null,
      os_version: typeof navigator !== 'undefined' ? (navigator.platform || null) : null,
      app_version: process.env.NEXT_PUBLIC_APP_VERSION ?? 'web',
    }).catch(() => { /* best-effort */ });
  } catch { /* best-effort */ }
}
