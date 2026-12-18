// The files of every open PR, for the PR gate's migration-number check (scripts/lib/pr-gate.mjs,
// checkMigrations openPrs). One GraphQL listing (`gh pr list --json number,files`) brings each open
// PR with its first 100 files; a PR whose list may be cut is read in full over REST.
//
// A list is trusted only when it is an array of fewer than 100 files. With 100 or more it may stop
// at the listing's page; absent or null it says nothing about the PR. Both are read in full, so
// a PR cannot hide a migration number behind an incomplete answer (TG-285, cross-review R1 of
// pr1682-gate-v1: the inline version took a null list as an empty one).

export const LISTING_PAGE = 100;

/**
 * listed: [{ number, files: [{ path }] | null | undefined }] as `gh pr list --json number,files` prints it.
 * readAll(number): every file path of that PR (the REST files endpoint).
 * Returns { prs: [{ number, files: string[] }], readInFull: number[] }.
 */
export function openPrFiles(listed, readAll) {
  if (!Array.isArray(listed)) throw new Error('the open PR listing is not an array');
  const readInFull = [];
  const prs = listed.map(({ number, files }) => {
    if (Array.isArray(files) && files.length < LISTING_PAGE) {
      return { number, files: files.map((file) => file.path) };
    }
    readInFull.push(number);
    return { number, files: readAll(number) };
  });
  return { prs, readInFull };
}
