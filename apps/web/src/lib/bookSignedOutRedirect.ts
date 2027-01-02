// ============================================================
// /book without a saved session: go to the login before React loads (TG-61).
//
// /book only works with a session, and its React guard sends everyone else to
// the login. That guard runs after the whole /book bundle downloads and runs:
// opened from outside (the welcome and win-back emails link to /book), a slow
// phone waited 4.7 s to reach a login that alone takes 1 s. This script runs
// while the HTML is still being read, and leaves for the login when the browser
// has no saved session at all.
//
// It never decides that a session is valid: with anything saved under the
// session key it stays, and React checks the session as before. A guard in
// sessionStorage stops it for 30 s after it redirected, so if the login ever
// sends the person back here (a session the script cannot see), React decides
// instead of the two pages bouncing.
//
// The service pages link to /book?service=<slug>. The login brings the person
// back with that service (TG-129), and with nothing else of the link.
// ============================================================

import type { ServiceTypeSlug } from '@tricigo/types';

/** Where a person without a session goes, with no service in the link. */
export const BOOK_SIGNED_OUT_TARGET = '/login?return=/book';

/** The services a link can ask for: the ones /book draws, in its order. */
export const BOOK_SERVICES = [
  'triciclo_basico', 'moto_standard', 'moto_deportiva', 'auto_standard', 'auto_confort', 'mensajeria',
] as const satisfies readonly ServiceTypeSlug[];

/** "?service=" inside the value of "return". The slugs need no escaping. */
const WITH_SERVICE = `${BOOK_SIGNED_OUT_TARGET}%3Fservice%3D`;

/** The same place the script goes to, for the React guard of /book. */
export function bookSignedOutTarget(search: string): string {
  const asked = new URLSearchParams(search).get('service');
  const service = BOOK_SERVICES.find((slug) => slug === asked);
  return service ? WITH_SERVICE + service : BOOK_SIGNED_OUT_TARGET;
}

/** sessionStorage key with the time of the last redirect. */
export const BOOK_REDIRECT_GUARD_KEY = 'tricigo_book_signed_out_redirect';

/** How long after a redirect the script stays out of the way. */
export const BOOK_REDIRECT_GUARD_MS = 30_000;

/**
 * The inline script, for the session key the web's Supabase client uses. It reads the link as
 * /book and bookSignedOutTarget do: an escaped value counts, and "service=" inside another one
 * does not.
 */
export function bookSignedOutRedirectScript(storageKey: string): string {
  return `(function(){try{
if(/(?:^|[#&])(?:access_token|refresh_token)=/.test(location.hash))return;
if(localStorage.getItem(${JSON.stringify(storageKey)}))return;
var g=${JSON.stringify(BOOK_REDIRECT_GUARD_KEY)};
var last=Number(sessionStorage.getItem(g))||0;
if(Date.now()-last<${BOOK_REDIRECT_GUARD_MS})return;
var s=new URLSearchParams(location.search).get('service');
sessionStorage.setItem(g,String(Date.now()));
location.replace(${JSON.stringify(BOOK_SERVICES)}.indexOf(s)<0?${JSON.stringify(BOOK_SIGNED_OUT_TARGET)}:${JSON.stringify(WITH_SERVICE)}+s);
}catch(e){}})();`;
}
