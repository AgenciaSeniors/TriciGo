// sms-phone.ts is a copy of normalizeRecipientPhone in
// packages/utils/src/deliveryForm.ts: Edge Functions run on Deno and do not
// import @tricigo/utils. This test imports BOTH copies and checks that they
// answer the same, so a change to one rule without the other fails here.
import { describe, expect, it } from 'vitest';

import { normalizeRecipientPhone as canonical } from '../../../packages/utils/src/deliveryForm';
import { normalizeSmsPhone } from './sms-phone';

// The input/stored pairs of normalizeRecipientPhone's tests, which are also the
// cases of public._normalize_recipient_phone (00717, supabase/tests/00717/cases.psv).
const CASES: Array<[string, string]> = [
  ['51234567', '+5351234567'],
  [' 5123-4567 ', '+5351234567'],
  ['5123 4567', '+5351234567'],
  ['53 51234567', '+5351234567'],
  ['+53 5123 4567', '+5351234567'],
  ['(+53) 5-123-4567', '+5351234567'],
  ['+5363234567', '+5363234567'],
  ['78123456', '+5378123456'],
  ['+53 24 123456', '+5324123456'],
  ['+1 (305) 555-0142', '+13055550142'],
  ['+34612345678', '+34612345678'],
  [' 123 ', '123'],
  ['5123456', '5123456'],
  ['512345678', '512345678'],
  ['15123456', '15123456'],
  ['+0123456789', '+0123456789'],
  ['Ana', 'Ana'],
];

// More shapes a stored number can have: none of them may make the two copies differ.
const MORE = [
  '', ' ', '50000000', '5350000000', '+5350000000', '53 5000 0000', '5.123.4567',
  '+53', '+535', '53', '0053 51234567', '+1 202 555 0140', '12025550140', '+12025550140',
  '+999999999999999', '+9999999999999999', '+53 8 1234567', '81234567', '91234567',
  '+5391234567', '5123456a', '+53-5-1234567', '\t51234567\n', '(53)51234567',
];

describe('normalizeSmsPhone', () => {
  it.each(CASES)('%j is texted as %j', (input, stored) => {
    expect(normalizeSmsPhone(input)).toBe(stored);
  });

  it('answers what normalizeRecipientPhone answers', () => {
    for (const input of [...CASES.map(([i]) => i), ...MORE]) {
      expect(normalizeSmsPhone(input), JSON.stringify(input)).toBe(canonical(input));
    }
  });

  it('is idempotent: a number it already normalized does not change', () => {
    for (const input of [...CASES.map(([i]) => i), ...MORE]) {
      const once = normalizeSmsPhone(input);
      expect(normalizeSmsPhone(once), JSON.stringify(input)).toBe(once);
    }
  });
});
