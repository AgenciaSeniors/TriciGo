// Guardrail: no Spanish a person reads is written outside t() in the driver app
// (follow-up of TG-92). With the app in English or Portuguese, text written
// straight into a screen still showed in Spanish. The scanner and what it
// reports are described in packages/screen-test/src/untranslatedText.ts.
//
// @tricigo/ui is checked by the passenger app's test.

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

const findings = scanUntranslatedApp(join(__dirname, '..', '..'), ['app', 'src']);

describe('driver app text written outside t()', () => {
  it('reads the sources', () => {
    // A scanner that stopped finding text would pass the check below. This one
    // stays Spanish on purpose: the team reads the SOS report.
    expect(findings).toContainEqual(
      expect.objectContaining({ file: 'src/components/DriverTripView.tsx', text: 'SOS activado por conductor durante viaje' }),
    );
  });

  it('has no Spanish outside t(), apart from the texts listed with their reason', () => {
    expect(checkUntranslated(findings, ALLOWED, IGNORED_FILES)).toEqual([]);
  });
});
