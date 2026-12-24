import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { bootI18n } from '../lib/i18nStartup';

// Copy found by the emulator test round of 2026-11-22 (docs/qa/bugs-rondas.md,
// R8-01 and R8-05). The wallet, the recharge sheet, the gift screen, the ride
// history and the ride detail called keys that existed in no locale file, so
// English and Portuguese showed the Spanish defaultValue.

const LANGUAGES = ['es', 'en', 'pt'] as const;

function source(path: string): string {
  return readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
}

function between(code: string, start: string, end?: string): string {
  const from = code.indexOf(start);
  if (from < 0) throw new Error(`"${start}" not found`);
  const to = end ? code.indexOf(end, from) : code.length;
  if (to < 0) throw new Error(`"${end}" not found`);
  return code.slice(from, to);
}

/**
 * Literal `fn('key', { ns: '…' })` calls, with the namespace they resolve in.
 * `fn` is the translate function's name in that code (`t`, or `tc` where a
 * screen keeps a second one for the common namespace).
 */
function usedKeys(code: string, defaultNs: string, fn = 't'): { ns: string; key: string }[] {
  const call = new RegExp(`\\b${fn}\\(\\s*(['"])([^'"]+)\\1\\s*(?:,\\s*\\{([^}]*)\\})?`, 'g');
  return [...code.matchAll(call)].flatMap((m) => {
    const raw = m[2];
    if (!raw) return [];
    const [prefix, rest] = raw.split(':');
    if (rest) return [{ ns: prefix!, key: rest }];
    return [{ ns: m[3]?.match(/\bns:\s*['"](\w+)['"]/)?.[1] ?? defaultNs, key: raw }];
  });
}

/** A key counts when it exists as is or with i18next plural suffixes. */
function exists(lng: string, ns: string, key: string): boolean {
  return ['', '_one', '_other'].some((suffix) => typeof i18n.getResource(lng, ns, key + suffix) === 'string');
}

function missing(keys: { ns: string; key: string }[]): string[] {
  return LANGUAGES.flatMap((lng) =>
    keys.filter(({ ns, key }) => !exists(lng, ns, key)).map(({ ns, key }) => `${lng} ${ns}:${key}`),
  );
}

function names(keys: { ns: string; key: string }[]): string[] {
  return keys.map(({ ns, key }) => `${ns}:${key}`);
}

function tr(lng: string, ns: string, key: string): string {
  return i18n.getFixedT(lng, ns)(key) as string;
}

const wallet = source('../../app/(tabs)/wallet.tsx');
const nativeWallet =
  between(wallet, 'function NativeWalletScreen', 'export default function WalletScreen') +
  source('../lib/transactionTitle.ts');
const gift = source('../../app/wallet/gift.tsx');
const rides = source('../../app/(tabs)/rides.tsx');
const webRides = between(rides, 'function WebRidesScreen', "useTranslation('rider')");
const nativeRides = between(rides, "useTranslation('rider')");
const rideDetail = source('../../app/ride/[id].tsx');

beforeAll(() => {
  bootI18n();
});

describe('wallet copy (R8-01)', () => {
  it('reads the keys of the native wallet and the recharge sheet', () => {
    expect(names(usedKeys(nativeWallet, 'common'))).toEqual(
      expect.arrayContaining(['common:wallet.balance_label', 'common:wallet.pay_with_card', 'common:wallet.txn_recharge']),
    );
  });

  it('has every key of the native wallet in es, en and pt', () => {
    expect(missing(usedKeys(nativeWallet, 'common'))).toEqual([]);
  });
});

describe('gift copy (R8-01)', () => {
  it('reads the keys of the gift screen', () => {
    expect(names(usedKeys(gift, 'common'))).toEqual(
      expect.arrayContaining(['common:gift.title', 'common:gift.send', 'common:gift.my_code']),
    );
  });

  it('has every key of the gift screen in es, en and pt', () => {
    expect(missing(usedKeys(gift, 'common'))).toEqual([]);
  });
});

describe('ride history copy (R8-01)', () => {
  it('reads the keys of both history screens', () => {
    expect(names(usedKeys(nativeRides, 'rider'))).toEqual(
      expect.arrayContaining(['rider:rides_history.no_rides_title', 'common:retry']),
    );
    expect(usedKeys(webRides, 'common').length).toBeGreaterThan(5);
  });

  it('names every service of the history filter in es, en and pt', () => {
    const list = rides.match(/const HISTORY_SERVICE_TYPES = \[([^\]]+)\]/)?.[1] ?? '';
    const services = [...list.matchAll(/'(\w+)'/g)].map((m) => m[1]!);
    expect(services).toEqual(['triciclo_basico', 'moto_standard', 'moto_deportiva', 'auto_standard', 'auto_confort', 'mensajeria', 'bicicleta_envio']);
    expect(missing(services.map((service) => ({ ns: 'rider', key: `service_type.${service}` })))).toEqual([]);
  });

  it('has every key of the native history in es, en and pt', () => {
    expect(missing(usedKeys(nativeRides, 'rider'))).toEqual([]);
  });

  it('has every key of the web history in es, en and pt', () => {
    expect(missing(usedKeys(webRides, 'common'))).toEqual([]);
  });
});

describe('ride detail copy (R8-01)', () => {
  const keys = [...usedKeys(rideDetail, 'rider'), ...usedKeys(rideDetail, 'common', 'tc')];

  it('reads the keys of the ride detail', () => {
    expect(names(keys)).toEqual(
      expect.arrayContaining(['common:fare_detail.total_charged', 'rider:delivery.otp_copy', 'common:copy_ride_id']),
    );
  });

  it('has every key of the ride detail in es, en and pt', () => {
    expect(missing(keys)).toEqual([]);
  });
});

describe('referral errors (R8-01)', () => {
  const codes = ['code_invalid', 'own_code', 'already_used', 'phone_required'];

  it('has the four referral errors in es, en and pt', () => {
    expect(missing(codes.map((code) => ({ ns: 'common', key: `profile.referral_error_${code}` })))).toEqual([]);
  });

  it('shows the referral errors in the language of the app', () => {
    expect(tr('en', 'common', 'profile.referral_error_code_invalid')).not.toMatch(/c[oó]digo/i);
    expect(tr('pt', 'common', 'profile.referral_error_own_code')).not.toBe(tr('es', 'common', 'profile.referral_error_own_code'));
  });
});

describe('help answers (R8-05)', () => {
  const answer = (lng: string, n: number) => tr(lng, 'common', `profile.faq_a${n}`);

  it.each(LANGUAGES)('follows the cancellation rule in %s', (lng) => {
    // The free window is per service (120 s, 180 s for Mensajería): no fixed minutes.
    for (const n of [3, 5]) expect(answer(lng, n)).not.toMatch(/\d+\s*(min|minuto|minute)/i);
    expect(answer(lng, 3)).not.toMatch(/del día|of the day|do dia/i);
    expect(answer(lng, 5)).not.toMatch(/sin penalizaci|without penalty|sem penalidade/i);
  });

  it.each(LANGUAGES)('names only what the app offers in %s', (lng) => {
    expect(answer(lng, 4)).not.toMatch(/transfer/i);
    // The settings row and the settings screen are called the same, and the answer uses that name.
    const settings = tr(lng, 'common', 'profile.settings');
    expect(tr(lng, 'common', 'profile.settings_title')).toBe(settings);
    expect(answer(lng, 10)).toContain(settings);
  });
});

describe('stop note (R8-09)', () => {
  it.each(LANGUAGES)('says the surcharge is added to the fare in %s', (lng) => {
    for (const [ns, key] of [['rider', 'ride.confirm_stop_note'], ['web', 'track.confirm_stop_note']] as const) {
      expect(tr(lng, ns, key)).not.toMatch(/ruta real|actual route|rota real/i);
    }
    expect(tr(lng, 'rider', 'ride.confirm_stop_note')).toBe(tr(lng, 'web', 'track.confirm_stop_note'));
  });
});

// Cross-review R1-01: the web gift page passed only a defaultValue with the values already built
// in. Once the key existed, i18next used the translation and the shared message said "{{code}}".
describe('translations get their values (cross-review R1-01)', () => {
  it.each(LANGUAGES)('the gift messages carry the code, the amount and the name in %s', (lng) => {
    const t = i18n.getFixedT(lng, 'common');
    const share = t('gift.share_code_message', { code: 'QA42' }) as string;
    expect(share).toContain('QA42');
    expect(share).not.toContain('{{');
    const sent = t('gift.success_msg', { amount: '500 TriciCoin', name: 'Ana' }) as string;
    expect(sent).toContain('500 TriciCoin');
    expect(sent).toContain('Ana');
  });

  /** The text of the call that starts at `from` (`t(`), up to its closing parenthesis. */
  function callAt(code: string, from: number): string {
    let depth = 0;
    let quote: string | null = null;
    for (let i = from; i < code.length; i++) {
      const c = code[i]!;
      if (quote) {
        if (c === '\\') i++;
        else if (c === quote) quote = null;
        continue;
      }
      if (c === "'" || c === '"' || c === '`') quote = c;
      else if (c === '(') depth++;
      else if (c === ')' && --depth === 0) return code.slice(from, i + 1);
    }
    return code.slice(from);
  }

  /** Every `fn('key', …)` call whose translation has {{placeholders}} the call does not pass. */
  function missingValues(code: string, ns: string, fn = 't'): string[] {
    const out: string[] = [];
    for (const m of code.matchAll(new RegExp(`\\b${fn}\\(\\s*(['"])([^'"]+)\\1`, 'g'))) {
      const raw = m[2]!;
      const [keyNs, key] = raw.includes(':') ? (raw.split(':') as [string, string]) : [ns, raw];
      const wanted = new Set(
        LANGUAGES.flatMap((lng) => {
          const value = i18n.getResource(lng, keyNs, key);
          return typeof value === 'string' ? [...value.matchAll(/\{\{(\w+)\}\}/g)].map((p) => p[1]!) : [];
        }),
      );
      if (wanted.size === 0) continue;
      // Without its string literals, the call shows only the names it passes.
      const call = callAt(code, m.index!).replace(/(['"`])(?:\\.|(?!\1)[^\\])*\1/g, "''");
      for (const name of wanted) {
        if (!new RegExp(`\\b${name}\\b`).test(call)) out.push(`${keyNs}:${key} needs ${name}`);
      }
    }
    return out;
  }

  it.each([
    ['../../app/(tabs)/wallet.tsx', 'common'],
    ['../../app/wallet/gift.tsx', 'common'],
    ['../../../driver/app/wallet/gift.tsx', 'common'],
    ['../../../web/src/app/wallet/gift/page.tsx', 'common'],
    ['../../app/(tabs)/rides.tsx', 'rider'],
    ['../../app/ride/[id].tsx', 'rider'],
    ['../components/RideActiveView.tsx', 'rider'],
    ['../../app/profile/referral.tsx', 'common'],
  ])('%s passes every value its translations use', (path, ns) => {
    expect(missingValues(source(path), ns)).toEqual([]);
  });
});
