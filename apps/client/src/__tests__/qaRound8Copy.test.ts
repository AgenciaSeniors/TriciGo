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
      expect.arrayContaining(['common:wallet.balance_label', 'common:wallet.pay_with_card', 'common:wallet.filter_all']),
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
    expect(services).toEqual(['triciclo_basico', 'moto_standard', 'moto_deportiva', 'auto_standard', 'auto_confort', 'mensajeria']);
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
      expect.arrayContaining(['rider:ride.trip_fare', 'rider:delivery.otp_copy', 'common:copy_ride_id']),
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
