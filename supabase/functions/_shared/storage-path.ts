// ============================================================
// Storage keys that reach Storage exactly as written.
//
// storage-upload authorizes a path and looks it up (driver_documents.storage_path), then hands the
// same string to storage-js 2.108.2, which pastes it into the request URL unencoded
// (`${url}/object/${bucket}/${path}`). The URL parser rewrites that before the request leaves:
// it deletes tabs, LF and CR anywhere, strips trailing spaces, resolves `.` and `..` segments and
// cuts at `?` or `#`. So a path the function checked could write a different key:
//  - `<own folder>/.<TAB>./<someone else>/…` passed the old `..` check and, once the tab is
//    deleted, stepped out into another user's folder (another driver's documents, another
//    person's public avatar). Found 2026-11-28 in the TG-25 review, present since the function
//    was written.
//  - `<reviewed key>?x=1`, `<reviewed key> ` or a `.` segment reached a reviewed driver document
//    while the row lookup saw another string, so the TG-25 lock did not fire.
//
// The rule: accept only a path the URL parser leaves alone, and authorize and look up that exact
// string. Pure module with no remote imports, so packages/api's vitest runs its test unmodified.
// ============================================================

// C0 controls and DEL. The URL parser deletes tab, LF and CR; the rest have no business in a key.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

/**
 * The path split into its segments, or null when it is unsafe: empty, absolute, with `\`, `%`,
 * `?`, `#` or a control character, with an empty, `.` or `..` segment or `..` anywhere, with a
 * segment that starts or ends with whitespace, or any other path the URL parser would change.
 */
export function safeStoragePath(path: string): string[] | null {
  if (!path || path.startsWith('/') || path.includes('\\') || path.includes('..')) return null;
  if (path.includes('%') || path.includes('?') || path.includes('#') || CONTROL.test(path)) return null;
  const segs = path.split('/');
  for (const seg of segs) {
    if (seg.trim() === '' || seg === '.' || seg !== seg.trim()) return null;
  }
  // Last word: build the URL the way storage-js does and check the key survives it unchanged.
  try {
    const url = new URL(`https://storage.invalid/object/bucket/${path}`);
    if (url.search || url.hash) return null;
    if (decodeURIComponent(url.pathname) !== `/object/bucket/${path}`) return null;
  } catch {
    return null;
  }
  return segs;
}
