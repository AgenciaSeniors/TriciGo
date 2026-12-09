// Guardrail: every translation key the passenger app uses is in es, en and pt (TG-92).
//
// On 2026-12-06 QA saw Spanish text in the English and Portuguese app: 236
// keys were written as t('key', { defaultValue: 'texto' }) with no entry in any
// locale file. The scanner and what it checks are described in
// packages/screen-test/src/i18nKeys.ts.

import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { resources } from '@tricigo/i18n/config';
import { checkUses, scanApp, type Resources } from '@tricigo/screen-test/i18n-keys';

/**
 * Modules that hold keys for a screen in another file, with the namespace that
 * screen translates them in. A module with keys and no useTranslation of its
 * own has to be listed here.
 */
const KEY_MODULES: Record<string, string> = {
  'src/hooks/useEmailConfirmation.ts': 'common', // errorKey, shown by the profile screens
  'src/lib/helpTicketPreset.ts': 'common', // subjectKey, app/profile/help.tsx
  'src/utils/corporateStatus.ts': 'rider', // labelKey, app/profile/corporate.tsx
};

const scans = scanApp(join(__dirname, '..', '..'), ['app', 'src'], KEY_MODULES);
const uses = scans.flatMap((scan) => scan.uses);

describe('passenger app translation keys (TG-92)', () => {
  it('reads the translate calls of the app', () => {
    // A scanner that stopped finding calls would pass every check below.
    expect(uses.length).toBeGreaterThan(1000);
    expect(uses).toContainEqual(expect.objectContaining({ file: 'app/support.tsx', ns: 'common', key: 'support.title' }));
    expect(uses).toContainEqual(expect.objectContaining({ file: 'app/support.tsx', ns: 'common', key: 'support.faq_q1' }));
  });

  it('can tell the namespace of every t and every key held in a constant', () => {
    expect(scans.flatMap((scan) => scan.unresolved)).toEqual([]);
  });

  it('has every key in es, en and pt, with the same {{values}}, and every call passes them', () => {
    expect(checkUses(uses, resources as unknown as Resources)).toEqual([]);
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
