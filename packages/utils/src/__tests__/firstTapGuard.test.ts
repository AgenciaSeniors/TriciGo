// ============================================================
// With the keyboard open, a scroll view takes the first tap to close it unless
// `keyboardShouldPersistTaps` lets the tap through, so a button under a field
// needs two taps. A strip inside a list that has the prop still takes the tap
// for itself: React Native asks every scroll view on the way to the button.
//
// react-native-web ignores the prop, so a rendered test cannot feel the lost
// tap. This reads every scroll view of the files that have a text field (or are
// drawn under one) and fails on the next one without the prop.
// ============================================================

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, it } from 'vitest';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const ROOTS = ['apps/client/app', 'apps/client/src', 'apps/driver/app', 'apps/driver/src', 'packages/ui/src'];
const SKIP_DIRS = new Set(['__tests__', 'node_modules']);
const FIELDS = new Set(['TextInput', 'Input', 'PlateField', 'AddressSearchInput']);
const SCROLLERS = new Set(['ScrollView', 'FlatList', 'SectionList', 'FlashList', 'Animated.ScrollView', 'Animated.FlatList']);
/** Drawn under a field that another file has. */
const UNDER_A_FIELD = ['apps/client/src/components/PartnerPlacesCarousel.tsx'];

/** How many scroll views of a file go without the prop, and why that is right. */
const WITHOUT: Record<string, readonly [number, string]> = {
  'apps/client/app/(auth)/login.tsx': [1, 'the legal texts, in their own window'],
  'apps/driver/app/(auth)/login.tsx': [1, 'the legal texts, in their own window'],
  'apps/client/app/(tabs)/index.tsx': [5, 'the home and its three strips, and the search for a driver: no field'],
  'apps/client/app/(tabs)/wallet.tsx': [4, 'the movements and their filters; the amount is typed in a sheet'],
  'apps/client/app/chat/[rideId].tsx': [1, 'the messages: a tap on them closes the keyboard'],
  'apps/client/app/dev/proxy-test.tsx': [1, 'a developer page, not in the app people use'],
  'apps/client/app/profile/ticket-detail.tsx': [1, 'the messages: a tap on them closes the keyboard'],
  'apps/driver/app/profile/ticket-detail.tsx': [1, 'the messages: a tap on them closes the keyboard'],
  'apps/client/app/profile/saved-locations.tsx': [1, 'the places; one is typed in a sheet'],
  'apps/driver/app/profile/help.tsx': [1, 'the questions and the tickets; one is typed in a sheet'],
  'apps/driver/app/wallet/recharge.tsx': [1, 'the end of a top-up: no field'],
  'apps/client/app/profile/referral.tsx': [1, 'pending: Referrals is being changed in its own branch'],
  'apps/driver/app/profile/referral.tsx': [1, 'pending: Referrals is being changed in its own branch'],
};

function screens(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) return SKIP_DIRS.has(entry.name) ? [] : screens(join(dir, entry.name));
    return entry.name.endsWith('.tsx') ? [join(dir, entry.name)] : [];
  });
}

/** Whether the file has a text field, and the lines of its scroll views without the prop. */
function read(file: string): { field: boolean; without: number[] } {
  const text = readFileSync(file, 'utf8');
  // Reading every screen took more than the 5 s of a test on a busy CI: only the ones that can scroll matter.
  if (![...SCROLLERS].some((tag) => text.includes(`<${tag}`))) return { field: false, without: [] };
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const without: number[] = [];
  let field = false;
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(source);
      if (FIELDS.has(tag)) field = true;
      if (SCROLLERS.has(tag)) {
        const lets = node.attributes.properties.some(
          (prop) => ts.isJsxAttribute(prop) && prop.name.getText(source) === 'keyboardShouldPersistTaps',
        );
        if (!lets) without.push(source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { field, without };
}

it('a button under a text field takes the first tap', () => {
  const found: Record<string, number[]> = {};
  for (const file of ROOTS.flatMap((root) => screens(join(REPO, root)))) {
    const name = relative(REPO, file).split(sep).join('/');
    const { field, without } = read(file);
    if ((field || UNDER_A_FIELD.includes(name)) && without.length > 0) found[name] = without;
  }
  // A count that changed is read again: add the prop, or say here why it goes without.
  const counted = Object.fromEntries(Object.entries(found).map(([name, lines]) => [name, lines.length]));
  const expected = Object.fromEntries(Object.entries(WITHOUT).map(([name, [count]]) => [name, count]));
  expect(counted, JSON.stringify(found, null, 1)).toEqual(expected);
}, 120_000);
