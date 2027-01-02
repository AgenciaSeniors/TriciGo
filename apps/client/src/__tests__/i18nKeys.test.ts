// Guardrail: every translation key the passenger app uses is in es, en and pt (TG-92).
//
// On 2026-12-06 QA saw Spanish text in the English and Portuguese app: 236
// keys were written as t('key', { defaultValue: 'texto' }) with no entry in any
// locale file. The scanner and what it checks are described in
// packages/screen-test/src/i18nKeys.ts.

import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { resources } from '@tricigo/i18n/config';
import { checkDefaults, checkStrings, checkUses, scanApp, type Dict, type Resources } from '@tricigo/screen-test/i18n-keys';

/**
 * Modules that hold keys for a screen in another file, with the namespace that
 * screen translates them in. A module with keys and no useTranslation of its
 * own has to be listed here.
 */
const KEY_MODULES: Record<string, string> = {
  'src/components/assistant/looks.ts': 'rider', // *Key, shown by the assistant's screen with the rider t
  'src/hooks/useEmailConfirmation.ts': 'common', // errorKey, shown by the profile screens
  'src/lib/helpTicketPreset.ts': 'common', // subjectKey, app/profile/help.tsx
  'src/utils/corporateStatus.ts': 'rider', // labelKey, app/profile/corporate.tsx
};

// @tricigo/ui's headers and fleet screens are shown by this app too.
const scans = [
  ...scanApp(join(__dirname, '..', '..'), ['app', 'src'], KEY_MODULES),
  ...scanApp(join(__dirname, '..', '..', '..', '..'), ['packages/ui/src']),
];
const uses = scans.flatMap((scan) => scan.uses);

describe('passenger app translation keys (TG-92)', () => {
  it('reads the translate calls of the app', () => {
    // A scanner that stopped finding calls would pass every check below.
    expect(uses.length).toBeGreaterThan(1000);
    expect(uses).toContainEqual(expect.objectContaining({ file: 'app/support.tsx', ns: 'common', key: 'support.title' }));
    expect(uses).toContainEqual(expect.objectContaining({ file: 'app/support.tsx', ns: 'common', key: 'support.faq_q1' }));
    // A key picked with ?:, a call outside a component and a @tricigo/ui screen.
    expect(uses).toContainEqual(expect.objectContaining({ file: 'src/lib/otpWaitText.ts', ns: 'common', key: 'auth.otp_rate_limited_wait_hours' }));
    expect(uses).toContainEqual(expect.objectContaining({ file: 'src/lib/authLink.ts', ns: 'common', key: 'auth.link_signin_body' }));
    expect(uses).toContainEqual(expect.objectContaining({ file: 'packages/ui/src/fleet/FleetDashboard.tsx', ns: 'driver' }));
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

  it('reports a sign-in link message that loses its translation', () => {
    const copy = structuredClone(resources) as unknown as Resources;
    for (const lng of ['en', 'pt']) delete ((copy[lng]!.common as Dict).auth as Dict).link_signin_title;
    expect(checkUses(uses, copy)).toContainEqual(
      expect.stringMatching(/^src\/lib\/authLink\.ts:\d+: common:auth\.link_signin_title is missing in en, pt$/),
    );
  });

  it('has in es, en and pt every other dotted string that is a key (a map, a constant, a helper that returns one)', () => {
    const strings = scans.flatMap((scan) => scan.strings);
    expect(strings.length).toBeGreaterThan(0);
    expect(checkStrings(strings, resources as unknown as Resources, { namespaces: ['rider'] })).toEqual([]);
  });

  it('writes no defaultValue as a ${} template', () => {
    expect(scans.flatMap((scan) => scan.templates)).toEqual([]);
  });

  it('every file in KEY_MODULES still holds keys', () => {
    for (const file of Object.keys(KEY_MODULES)) {
      expect(uses.some((use) => use.file === file), file).toBe(true);
    }
  });
});
