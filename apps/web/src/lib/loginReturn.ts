// ============================================================
// Where a person goes after the login (TG-130).
//
// A page that needs a session sends people to /login?return=<path and query>.
// /login keeps that destination in sessionStorage, because the sign-in can
// leave the page (Google, Apple) or go through /complete-profile and
// /verify-phone before it ends. The last step takes it with popReturnTo().
// ============================================================

import { safeInternalPath } from '@tricigo/utils/htmlSafety';

export const RETURN_TO_KEY = 'tricigo_return_to';

/** Steps of the sign-in itself: never a destination, or the person would stay in a loop. */
const SIGN_IN_ROUTES = ['/login', '/auth', '/complete-profile', '/verify-phone'];

function isUnder(path: string, route: string): boolean {
  const pathname = path.split(/[?#]/)[0]!;
  return pathname === route || pathname.startsWith(`${route}/`);
}

/** Same-site paths only. safeInternalPath also refuses "/\host", which browsers read as "//host". */
export function sanitizeReturnTo(value: string | null | undefined): string | null {
  const path = safeInternalPath(value?.trim());
  if (!path || SIGN_IN_ROUTES.some((route) => isUnder(path, route))) return null;
  return path;
}

/** The login, with the page to come back to. */
export function loginHref(returnTo: string | null | undefined): string {
  const path = sanitizeReturnTo(returnTo);
  return path ? `/login?return=${encodeURIComponent(path).replace(/%2F/g, '/')}` : '/login';
}

/** Sends a person without a session to the login, to come back to this page and its query. */
export function redirectToLogin(router: { replace: (href: string) => void }): void {
  const { pathname, search } = window.location;
  // Already there: a second call would replace the login with one that forgot the destination.
  if (pathname === '/login') return;
  router.replace(loginHref(pathname + search));
}

/** Keeps the destination; with nothing valid to keep, forgets the one from an earlier visit. */
export function rememberReturnTo(value: string | null | undefined): void {
  const path = sanitizeReturnTo(value);
  try {
    if (path) sessionStorage.setItem(RETURN_TO_KEY, path);
    else sessionStorage.removeItem(RETURN_TO_KEY);
  } catch {
    // Storage blocked: the person ends in /book.
  }
}

export function peekReturnTo(): string | null {
  try {
    return sanitizeReturnTo(sessionStorage.getItem(RETURN_TO_KEY));
  } catch {
    return null;
  }
}

/** Reads the destination and forgets it. */
export function popReturnTo(): string | null {
  const path = peekReturnTo();
  rememberReturnTo(null);
  return path;
}

/** The step a signed-in account still has to finish, or null. */
export function pendingProfileStep(
  profile: { full_name?: string | null; phone?: string | null },
): '/complete-profile' | '/verify-phone' | null {
  if (!profile.full_name) return '/complete-profile';
  if (!profile.phone) return '/verify-phone';
  return null;
}

/** First match wins, so the longer path goes first. */
const SUBTITLES: ReadonlyArray<readonly [route: string, key: string]> = [
  ['/book', 'auth.subtitle'],
  ['/empresas', 'auth.subtitle_business'],
  ['/wallet/gift', 'auth.subtitle_gift'],
  ['/gift', 'auth.subtitle_gift'],
  ['/wallet', 'auth.subtitle_wallet'],
  ['/rides', 'auth.subtitle_rides'],
  ['/track', 'auth.subtitle_rides'],
  ['/support', 'auth.subtitle_support'],
];

/** The line under the logo of /login: what the person signs in for. */
export function loginSubtitleKey(returnTo: string | null): string {
  if (!returnTo) return 'auth.subtitle';
  return SUBTITLES.find(([route]) => isUnder(returnTo, route))?.[1] ?? 'auth.subtitle_continue';
}
