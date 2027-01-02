/**
 * The code of a /promo, /refer or /gift link, from the useParams() of its page.
 *
 * Next gives the page the code after encodeURIComponent, so it is decoded once:
 * without that, the page passed on "VERANO-20%20" or "CUMPLEA%C3%91OS", which no
 * code is. Encode it again to put it in an address. The share cards do not use
 * this: see shareCode in codeLinkShare.ts.
 */
export function codeFromParam(param: string | string[] | undefined): string {
  const raw = typeof param === 'string' ? param : '';
  try {
    return decodeURIComponent(raw).trim();
  } catch {
    return raw.trim();
  }
}
