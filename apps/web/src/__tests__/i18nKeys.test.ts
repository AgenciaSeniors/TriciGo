// Guardrail: every translation key the web uses is in es, en and pt (TG-92).
//
// On 2026-12-09 the web had 455 keys written as t('key', { defaultValue })
// with no entry in any locale file, so English and Portuguese showed Spanish.
// The scanner and what it checks are described in packages/screen-test/src/i18nKeys.ts.

import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { resources } from '@tricigo/i18n/config';
import { checkDefaults, checkStrings, checkUses, scanApp, type Resources } from '@tricigo/screen-test/i18n-keys';

/**
 * Modules that hold keys for a page in another file, with the namespace that
 * page translates them in. A module with keys and no useTranslation of its
 * own has to be listed here.
 */
const KEY_MODULES: Record<string, string> = {
  // The refusals of an invitation, for the two screens of the web that show them.
  'src/components/company/invitationErrors.ts': 'web',
  // And of a shipment of a business.
  'src/components/company/shipmentErrors.ts': 'web',
  'src/components/company/shipmentStates.ts': 'web',
  'src/components/company/shopParcel.ts': 'web',
};

const scans = scanApp(join(__dirname, '..', '..'), ['src'], KEY_MODULES);
const uses = scans.flatMap((scan) => scan.uses);

describe('web translation keys (TG-92)', () => {
  it('reads the translate calls of the web', () => {
    // A scanner that stopped finding calls would pass every check below.
    expect(uses.length).toBeGreaterThan(1000);
    expect(uses).toContainEqual(expect.objectContaining({ file: 'src/app/book/page.tsx', ns: 'web', key: 'book.price_updated' }));
    // A key picked with ?:.
    expect(uses).toContainEqual(expect.objectContaining({ file: 'src/components/ActiveRideBanner.tsx', key: 'active_ride_banner.title_delivery' }));
  });

  it('can tell the namespace of every t and every key held in a constant', () => {
    expect(scans.flatMap((scan) => scan.unresolved)).toEqual([]);
  });

  it('has every key in es, en and pt, with the same {{values}}, and every call passes them', () => {
    expect(checkUses(uses, resources as unknown as Resources)).toEqual([]);
  });

  it('passes as each defaultValue the Spanish of its key', () => {
    // The default never shows once the key is in es; a different one misleads whoever reads the code.
    expect(checkDefaults(uses, resources as unknown as Resources)).toEqual([]);
  });

  it('has in es, en and pt every other dotted string that is a key (a map, a constant, a helper that returns one)', () => {
    const strings = scans.flatMap((scan) => scan.strings);
    expect(strings.length).toBeGreaterThan(0);
    expect(checkStrings(strings, resources as unknown as Resources, { namespaces: ['web'] })).toEqual([]);
  });

  it('writes no defaultValue as a ${} template', () => {
    expect(scans.flatMap((scan) => scan.templates)).toEqual([]);
  });
});
