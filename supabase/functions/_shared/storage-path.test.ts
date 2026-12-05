import { describe, expect, it } from 'vitest';
import { safeStoragePath } from './storage-path';

const DP = '00000000-0000-4000-8000-000000000301';
const VICTIM = '00000000-0000-4000-8000-000000000302';

// storage-js 2.108.2 pastes the path into the request URL unencoded, and the URL parser rewrites
// it before the request leaves. Every spelling below reaches a different key than the string the
// function authorized and looked up, so it has to be refused.
describe('safeStoragePath', () => {
  it('keeps a plain key, split into its segments', () => {
    expect(safeStoragePath(`driver-docs/${DP}/drivers_license/1760000000000-licencia.jpg`)).toEqual([
      'driver-docs', DP, 'drivers_license', '1760000000000-licencia.jpg',
    ]);
  });

  it.each([
    ['inner spaces', `driver-docs/${DP}/national_id/1760000000000-Mi carnet.jpg`],
    ['accents and ñ', `driver-docs/${DP}/national_id/1760000000000-carné_ñ.pdf`],
    ['dots inside a name', `driver-docs/${DP}/national_id/1760000000000-a.b.c.jpg`],
    ['a name starting with a dot', `${DP}/.avatar.jpg`],
    ['parentheses and an apostrophe', `driver-docs/${DP}/national_id/1760000000000-foto (1) d'Ana.jpg`],
  ])('keeps a key with %s', (_label, path) => {
    expect(safeStoragePath(path)).not.toBeNull();
  });

  it.each([
    ['empty', ''],
    ['a leading slash', `/driver-docs/${DP}/a.jpg`],
    ['a trailing slash', `driver-docs/${DP}/`],
    ['an empty segment', `driver-docs//${DP}/a.jpg`],
    ['a whitespace-only segment', `driver-docs/ /${DP}/a.jpg`],
    ['a .. segment', `driver-docs/${DP}/../${VICTIM}/a.jpg`],
    ['.. inside a name', `driver-docs/${DP}/a..jpg`],
    ['a . segment', `driver-docs/${DP}/./drivers_license/a.jpg`],
    ['a tab that turns .<TAB>. into ..', `driver-docs/${DP}/.\t./${VICTIM}/drivers_license/a.jpg`],
    ['a tab inside a name', `driver-docs/${DP}/drivers_license/lic\tencia.jpg`],
    ['a newline inside a name', `driver-docs/${DP}/drivers_license/lic\nencia.jpg`],
    ['a carriage return', `driver-docs/${DP}/drivers_license/licencia.jpg\r`],
    ['a DEL character', `driver-docs/${DP}/drivers_license/lic\u007fencia.jpg`],
    ['a null byte', `driver-docs/${DP}/a\u0000.jpg`],
    ['a trailing space', `driver-docs/${DP}/drivers_license/licencia.jpg `],
    ['a leading space in a segment', `driver-docs/${DP}/ drivers_license/a.jpg`],
    ['a query string', `driver-docs/${DP}/drivers_license/licencia.jpg?x=1`],
    ['a fragment', `driver-docs/${DP}/drivers_license/licencia.jpg#x`],
    ['percent-encoding', `driver-docs/${DP}/drivers_license/licencia%2ejpg`],
    ['a backslash', `driver-docs\\${DP}\\a.jpg`],
  ])('refuses a key with %s', (_label, path) => {
    expect(safeStoragePath(path)).toBeNull();
  });
});
