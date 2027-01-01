import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  DRIVER_CANCELLATION_REASONS,
  EXEMPT_CANCELLATION_REASONS,
  PASSENGER_CANCELLATION_REASONS,
} from '@tricigo/types';
import {
  CANCELLATION_REASON_TEXT,
  SCHEDULED_SEARCH_ABANDONED_TEXT,
  cancellationReasonText,
  isKnownCancellationReason,
} from '../cancellationReason';

const LOCALES = join(dirname(fileURLToPath(import.meta.url)), '../../../i18n/src/locales');

function cancelReasonBlock(locale: string): Record<string, string> {
  const json = JSON.parse(readFileSync(join(LOCALES, locale, 'common.json'), 'utf8')) as {
    cancel_reason?: Record<string, string>;
  };
  return json.cancel_reason ?? {};
}

/** A t() that knows nothing: returns the default, like the admin panel does for `common:` keys. */
const noTranslations = (_key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? _key;

/** A t() backed by es/common.json, so a key that is missing shows up as the key. */
const spanish = (() => {
  const block = cancelReasonBlock('es');
  return (key: string) => {
    const code = key.match(/^common:cancel_reason\.(.+)$/)?.[1];
    return (code && block[code]) || key;
  };
})();

const ALL_KEYS = [...Object.keys(CANCELLATION_REASON_TEXT), 'searching_abandoned_scheduled'];

describe('cancellationReasonText', () => {
  it('turns the code the server writes when nobody watched the search into a sentence', () => {
    const text = cancellationReasonText('searching_abandoned', spanish);
    expect(text).toBe('La búsqueda se canceló porque la app o la página estuvo cerrada o sin conexión unos minutos');
    expect(text).not.toContain('searching_abandoned');
  });

  it('says a scheduled ride was not taken in time, since its app may never have closed', () => {
    expect(cancellationReasonText('searching_abandoned', spanish, { is_scheduled: true })).toBe(
      SCHEDULED_SEARCH_ABANDONED_TEXT,
    );
    expect(cancellationReasonText('searching_abandoned', spanish, { is_scheduled: false })).toBe(
      CANCELLATION_REASON_TEXT.searching_abandoned,
    );
  });

  it('gives every reason a passenger or driver can pick a sentence', () => {
    const picked = new Set([
      ...PASSENGER_CANCELLATION_REASONS,
      ...DRIVER_CANCELLATION_REASONS,
      ...EXEMPT_CANCELLATION_REASONS,
    ]);
    for (const code of picked) {
      expect(isKnownCancellationReason(code)).toBe(true);
      expect(cancellationReasonText(code, spanish)).toBe(CANCELLATION_REASON_TEXT[code]);
    }
  });

  it('tells what happened, in the third person, for the driver reasons of 00726', () => {
    // The driver's sheet says "Acepté por error"; here the passenger and the panel read it too.
    expect(cancellationReasonText('too_far', spanish)).toBe('La recogida estaba muy lejos');
    expect(cancellationReasonText('accepted_by_mistake', spanish)).toBe('El conductor aceptó por error');
    expect(cancellationReasonText('rider_asked', spanish)).toBe('El pasajero pidió cancelar');
    expect(cancellationReasonText('cant_find_rider', spanish)).toBe('El conductor no encontró al pasajero o la dirección');
    // The panel does not load `common`: the fallback in the code says the same.
    for (const code of ['too_far', 'accepted_by_mistake', 'rider_asked', 'cant_find_rider']) {
      expect(cancellationReasonText(code, noTranslations)).toBe(cancellationReasonText(code, spanish));
    }
  });

  it('names the codes older app builds sent (March to July 2026) like their current ones', () => {
    // #768 replaced them; rides of that time still hold them, and an unknown code would be hidden.
    expect(cancellationReasonText('passenger_no_show', spanish)).toBe(cancellationReasonText('no_show', spanish));
    expect(cancellationReasonText('user_canceled', spanish)).toBe(cancellationReasonText('rider_canceled', spanish));
  });

  it('never shows a known code as stored', () => {
    for (const code of Object.keys(CANCELLATION_REASON_TEXT)) {
      const text = cancellationReasonText(code, spanish);
      expect(text).toBeTruthy();
      expect(text).not.toContain(code);
    }
  });

  it('falls back to the Spanish sentence when the namespace is not loaded', () => {
    expect(cancellationReasonText('admin_cancel', noTranslations)).toBe('Cancelado por el equipo de TriciGo');
    expect(cancellationReasonText('searching_abandoned', noTranslations, { is_scheduled: true })).toBe(
      SCHEDULED_SEARCH_ABANDONED_TEXT,
    );
  });

  it('keeps a sentence a person wrote', () => {
    expect(cancellationReasonText('Cancelado por el pasajero', spanish)).toBe('Cancelado por el pasajero');
    expect(cancellationReasonText('  No contesta el teléfono ', spanish)).toBe('No contesta el teléfono');
    expect(cancellationReasonText('duplicado', spanish)).toBe('duplicado');
  });

  it('hides a code it does not know, and an empty reason', () => {
    expect(cancellationReasonText('some_future_code', spanish)).toBeNull();
    expect(cancellationReasonText('stale_v2_timeout', spanish)).toBeNull();
    expect(cancellationReasonText('', spanish)).toBeNull();
    expect(cancellationReasonText('   ', spanish)).toBeNull();
    expect(cancellationReasonText(null, spanish)).toBeNull();
    expect(cancellationReasonText(undefined, spanish)).toBeNull();
  });

  it('does not take an inherited property for a code', () => {
    expect(isKnownCancellationReason('constructor')).toBe(false);
    expect(isKnownCancellationReason('hasOwnProperty')).toBe(false);
    // Read as a word someone typed, never as Object.prototype.constructor.
    expect(cancellationReasonText('constructor', spanish)).toBe('constructor');
  });
});

describe('cancel_reason texts in the locales', () => {
  it.each(['es', 'en', 'pt'])('%s/common.json has every key and nothing else', (locale) => {
    const block = cancelReasonBlock(locale);
    expect(Object.keys(block).sort()).toEqual([...ALL_KEYS].sort());
    for (const key of ALL_KEYS) expect(block[key]?.trim()).toBeTruthy();
  });

  it('es/common.json says the same as the Spanish fallback in the code', () => {
    const block = cancelReasonBlock('es');
    for (const [code, text] of Object.entries(CANCELLATION_REASON_TEXT)) expect(block[code]).toBe(text);
    expect(block.searching_abandoned_scheduled).toBe(SCHEDULED_SEARCH_ABANDONED_TEXT);
  });

  it.each(['es', 'en', 'pt'])('%s texts use no dash as punctuation', (locale) => {
    for (const text of Object.values(cancelReasonBlock(locale))) {
      expect(text).not.toMatch(/[—–]| - /);
    }
  });
});

it('names a scheduled price-rise cancellation without exposing the server code', () => {
  expect(cancellationReasonText('scheduled_price_rose', spanish)).toBe('Cancelado porque subió el precio del viaje programado');
});
