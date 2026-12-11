// Guardrail: no Spanish a person reads is written outside t() in the passenger
// app (follow-up of TG-92). With the app in English or Portuguese, text written
// straight into a screen still showed in Spanish. The scanner and what it
// reports are described in packages/screen-test/src/untranslatedText.ts.
//
// @tricigo/ui is shown by both apps; it is checked here, not in the driver's test.

import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import {
  checkUntranslated,
  scanUntranslatedApp,
  type Allowed,
  type IgnoredFile,
} from '@tricigo/screen-test/untranslated-text';

/** Spanish that stays Spanish in every language, each with its reason. */
const ALLOWED: Allowed[] = [];

/** Files nothing in is checked, each with its reason. */
const IGNORED_FILES: IgnoredFile[] = [];

const findings = [
  ...scanUntranslatedApp(join(__dirname, '..', '..'), ['app', 'src']),
  ...scanUntranslatedApp(join(__dirname, '..', '..', '..', '..'), ['packages/ui/src']),
];

describe('passenger app text written outside t()', () => {
  it('reads the sources', () => {
    // A scanner that stopped finding text would pass the check below. This one
    // stays Spanish on purpose: the server reads it (00546).
    expect(findings).toContainEqual(
      expect.objectContaining({ file: 'src/components/AddressSearchInput.tsx', text: 'Cerca de ${}' }),
    );
  });

  it('has no Spanish outside t(), apart from the texts listed with their reason', () => {
    expect(checkUntranslated(findings, ALLOWED, IGNORED_FILES)).toEqual([]);
  });
});
