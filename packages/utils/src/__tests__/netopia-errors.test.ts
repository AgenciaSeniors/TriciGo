import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { NETOPIA_ERROR_KEYS, translateNetopiaError } from '../netopia-errors';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const common = (lng: string) => JSON.parse(readFileSync(join(ROOT, `packages/i18n/src/locales/${lng}/common.json`), 'utf8'));
/** The `t` of a screen in that language, which fails with a key that is not there. */
const screenT = (lng: string) => (key: string) => {
  const text = key.replace('common:', '').split('.').reduce<unknown>((at, part) => (at as Record<string, unknown>)?.[part], common(lng));
  if (typeof text !== 'string') throw new Error(`${lng}: no ${key}`);
  return text;
};
const MESSAGES = Object.keys(NETOPIA_ERROR_KEYS);
/** What payment_intents.error_message has in production besides NETOPIA's messages. */
const NOT_FOR_PEOPLE = [
  'Error: netopia returned non-JSON response (HTTP 403): <!doctype html><meta charset="utf-8">',
  'abandoned: no completion within 24h', 'ntpid_not_stored: intent row not updated', 'Some new error from NETOPIA', null, undefined, '', '   ',
];

describe.each(['es', 'en', 'pt'])('why NETOPIA refused a payment, in %s', (lng) => {
  const t = screenT(lng);

  it('each message it is known to send has its words, and never its own', () => {
    for (const raw of MESSAGES) {
      const said = translateNetopiaError(raw, t);
      expect(said, raw).not.toBe(t('common:payment_refused.other'));
      expect(said, raw).not.toContain(raw);
      expect(translateNetopiaError(` ${raw} `, t)).toBe(said);
    }
    expect(translateNetopiaError('Invalid CVV', t)).toContain('CVV');
  });

  it('anything else says only that the payment was not approved', () => {
    for (const raw of NOT_FOR_PEOPLE) expect(translateNetopiaError(raw, t), String(raw)).toBe(t('common:payment_refused.other'));
  });

  // NETOPIA can confirm a payment after a refusal (2026-05-23): it was charged.
  it('never says that the card was not charged, nor asks to pay again', () => {
    for (const text of [...Object.values<string>(common(lng).payment_refused), t('common:wallet.before_paying_again')]) {
      expect(text).not.toMatch(/no fue cobrada|no se cobró|not charged|não foi cobrad|reintent|inténtalo|try again|tente/i);
    }
  });
});

it('the push of a failed recharge knows the same messages', () => {
  const push = readFileSync(join(ROOT, 'supabase/functions/_shared/netopia-errors.ts'), 'utf8');
  const map = push.slice(push.indexOf('NETOPIA_ERROR_MAP'), push.indexOf('};'));
  expect([...map.matchAll(/^ {2}'([^']+)':/gm)].map((m) => m[1]).sort()).toEqual([...MESSAGES].sort());
});
