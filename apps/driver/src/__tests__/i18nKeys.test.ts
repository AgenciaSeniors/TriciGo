// Guardrail: every translation key the driver app uses is in es, en and pt (TG-92).
//
// On 2026-12-09 the driver app had 311 keys written as t('key', { defaultValue })
// with no entry in any locale file, so English and Portuguese showed Spanish.
// The scanner and what it checks are described in packages/screen-test/src/i18nKeys.ts.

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
  'src/components/assistant/looks.ts': 'driver', // *Key, shown by the assistant's screen with the driver t
  'src/hooks/finishRidePhase.ts': 'driver', // key, shown by useFinishRide's screens with the driver t
  'src/hooks/useEmailConfirmation.ts': 'common', // errorKey, shown by the home and profile screens
  'src/utils/offerVehicle.ts': 'driver', // labelKey, read by the offer card's picture
  'src/utils/destinationConfirmation.ts': 'driver', // titleKey and detailKey, said by the trip sheet and by useDriverRide's notices
  'src/utils/waitReading.ts': 'driver', // key, shown by WaitTimer with the driver t
};

/** Dotted strings that start like a key of the app and are something else. */
const NOT_KEYS = [
  'ride.complete', // the offline queue's name for a ride completion (src/hooks/useDriverRide.ts)
];

// @tricigo/ui's headers and fleet screens are shown by this app too.
const scans = [
  ...scanApp(join(__dirname, '..', '..'), ['app', 'src'], KEY_MODULES),
  ...scanApp(join(__dirname, '..', '..', '..', '..'), ['packages/ui/src']),
];
const uses = scans.flatMap((scan) => scan.uses);

describe('driver app translation keys (TG-92)', () => {
  it('reads the translate calls of the app', () => {
    // A scanner that stopped finding calls would pass every check below.
    expect(uses.length).toBeGreaterThan(1000);
    expect(uses).toContainEqual(expect.objectContaining({ file: 'app/(tabs)/wallet.tsx', ns: 'driver', key: 'wallet.recharge' }));
    // A key picked with ?:, calls outside a component, a t received as tc and a @tricigo/ui screen.
    expect(uses).toContainEqual(expect.objectContaining({ file: 'src/lib/otpWaitText.ts', ns: 'common', key: 'auth.otp_rate_limited_wait_hours' }));
    expect(uses).toContainEqual(expect.objectContaining({ file: 'src/lib/authLink.ts', ns: 'common', key: 'auth.link_signin_body' }));
    expect(uses).toContainEqual(expect.objectContaining({ file: 'src/lib/overlayPrompt.ts', ns: 'driver', key: 'overlay.prompt_title' }));
    expect(uses).toContainEqual(expect.objectContaining({ file: 'src/lib/documentUploadError.ts', ns: 'common', key: 'errors.document_locked' }));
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

  it('reports a sign-in link or overlay prompt message that loses its translation', () => {
    const copy = structuredClone(resources) as unknown as Resources;
    for (const lng of ['en', 'pt']) {
      delete ((copy[lng]!.common as Dict).auth as Dict).link_signin_title;
      delete ((copy[lng]!.driver as Dict).overlay as Dict).xiaomi_title;
    }
    const problems = checkUses(uses, copy);
    expect(problems).toContainEqual(expect.stringMatching(/^src\/lib\/authLink\.ts:\d+: common:auth\.link_signin_title is missing in en, pt$/));
    expect(problems).toContainEqual(expect.stringMatching(/^src\/lib\/overlayPrompt\.ts:\d+: driver:overlay\.xiaomi_title is missing in en, pt$/));
  });

  it('has in es, en and pt every other dotted string that is a key (a map, a constant, a helper that returns one)', () => {
    const strings = scans.flatMap((scan) => scan.strings);
    expect(strings.length).toBeGreaterThan(0);
    expect(checkStrings(strings, resources as unknown as Resources, { namespaces: ['driver'], notKeys: NOT_KEYS })).toEqual([]);
  });

  it('every string in NOT_KEYS is still in the app and still looks like a key', () => {
    const strings = scans.flatMap((scan) => scan.strings);
    for (const text of NOT_KEYS) {
      expect(strings.some((s) => s.text === text), text).toBe(true);
      expect(checkStrings(strings.filter((s) => s.text === text), resources as unknown as Resources, { namespaces: ['driver'] }), text).not.toEqual([]);
    }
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
