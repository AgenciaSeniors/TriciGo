/**
 * One header for the whole app (TG-104): a screen that needs a back button uses
 * the shared `ScreenHeader` of @tricigo/ui (or `ProfileScreenHeader`, which is
 * the same header), never a back arrow or a «← Volver» link of its own.
 *
 * ALLOWED lists the files left for later and the arrows that are not a back
 * button, each with its reason. An entry that no longer finds anything fails,
 * so the list only shrinks.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const APP = path.resolve(__dirname, '../..');
const OWN_BACK = /name=["'](arrow-back|chevron-back)["']|name: ['"](arrow-back|chevron-back)['"]|←/;

const ALLOWED: Record<string, string> = {
  // The home is the busiest screen of the app (open PRs #1551, #1524, #1474, #1463, #1434): left for last.
  'app/(tabs)/index.tsx': 'home, left for last',
  // The month steppers of the invoice and report pickers, not a back button.
  'app/profile/corporate.tsx': 'month stepper',
  // A back arrow inside the full-screen map overlay that confirms a pin.
  'src/components/ConfirmLocationScreen.tsx': 'map overlay',
  // The auth screens keep their own layout (logo, OTP boxes): left for later.
  'app/(auth)/verify-otp.tsx': 'auth, left for later',
  // The «← Volver» link closes the address search sheet.
  'src/components/AddressSearchInput.tsx': 'search sheet',
};

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '__tests__') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.name.endsWith('.tsx')) out.push(full);
  }
  return out;
}

const files = [...walk(path.join(APP, 'app')), ...walk(path.join(APP, 'src'))]
  .map((f) => path.relative(APP, f).split(path.sep).join('/'));
const withOwnBack = files.filter((f) => OWN_BACK.test(fs.readFileSync(path.join(APP, f), 'utf8')));

describe('one shared header (TG-104)', () => {
  it('no screen draws its own back button', () => {
    expect(withOwnBack.filter((f) => !(f in ALLOWED))).toEqual([]);
  });

  it('every allowlist entry still finds something', () => {
    expect(Object.keys(ALLOWED).filter((f) => !withOwnBack.includes(f))).toEqual([]);
  });
});
