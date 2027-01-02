import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getErrorMessage } from '../errors';

const LOCALES_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../../i18n/src/locales');
const NETWORK_ES = 'Sin conexión a internet. Verifica tu red e intenta de nuevo.';
const SESSION_ES = 'Sesión expirada. Inicia sesión de nuevo.';
const GENERIC = 'Error inesperado. Intenta de nuevo.';

describe('getErrorMessage', () => {
  it('returns the generic message for null / undefined', () => {
    expect(getErrorMessage(null)).toBe(GENERIC);
    expect(getErrorMessage(undefined)).toBe(GENERIC);
  });

  it('returns the generic message when the error carries no message at all', () => {
    expect(getErrorMessage(new Error(''))).toBe(GENERIC);
    expect(getErrorMessage('')).toBe(GENERIC);
    expect(getErrorMessage({})).toBe(GENERIC);
  });

  it('passes short messages through unchanged', () => {
    expect(getErrorMessage(new Error('customer_has_active_ride'))).toBe('customer_has_active_ride');
    expect(getErrorMessage('ride_rate_limited')).toBe('ride_rate_limited');
  });

  it('maps HTTP status codes before reading the message', () => {
    expect(getErrorMessage({ status: 401, message: 'nope' })).toContain('Sesión expirada');
    expect(getErrorMessage({ status: 429 })).toContain('Demasiados intentos');
    expect(getErrorMessage({ status: 503 })).toContain('Error del servidor');
  });

  it.each([
    ['RECHARGE_TIMEOUT', 'recharge_timeout'], ['RECHARGE_LIMIT', 'recharge_limit'], ['RECHARGE_RATE_UNAVAILABLE', 'recharge_rate_unavailable'],
    ['RECHARGE_COMPANY_NOT_ALLOWED', 'recharge_company_not_allowed'], ['RECHARGE_NOT_STARTED', 'recharge_not_started'], ['region_unsupported', 'card_region'],
  ])('a card payment that did not start (%s) is said in the language of the app', (code, key) => {
    const err = Object.assign(new Error('x'), { code });
    for (const lng of ['es', 'en', 'pt']) {
      const { errors } = JSON.parse(readFileSync(join(LOCALES_DIR, lng, 'common.json'), 'utf8'));
      expect(getErrorMessage(err, (k) => errors[k.replace('common:errors.', '')]), lng).toBe(errors[key]);
      if (lng === 'es') expect(getErrorMessage(err)).toBe(errors[key]);
    }
  });

  it('a payment refused for the session says that, not that it could not be opened', () => {
    expect(getErrorMessage(Object.assign(new Error('x'), { code: 'RECHARGE_NOT_STARTED', status: 401 }))).toContain('Sesión expirada');
    expect(getErrorMessage(Object.assign(new Error('x'), { code: 'RECHARGE_NOT_STARTED', status: 429 }))).toContain('Demasiados intentos');
  });

  // The bug this file was written for: a rider outside Cuba tapped "Solicitar",
  // Zod rejected all four coordinates, and the resulting 264-char message was
  // silently discarded — the toast said "Error inesperado" and the real reason
  // never reached the user (or the logs they could read). Long messages must be
  // clipped for display, never dropped.
  it('clips an overlong message instead of discarding it', () => {
    const long = `Validation error: ${'pickup_latitude: Number must be greater than or equal to 19.5; '.repeat(4)}`;
    expect(long.length).toBeGreaterThan(200);

    const result = getErrorMessage(new Error(long));

    expect(result).not.toBe(GENERIC);
    expect(result.startsWith('Validation error: pickup_latitude')).toBe(true);
    expect(result.length).toBeLessThanOrEqual(200);
    expect(result.endsWith('…')).toBe(true);
  });

  it('clips an overlong bare string', () => {
    const long = 'x'.repeat(500);

    const result = getErrorMessage(long);

    expect(result).not.toBe(GENERIC);
    expect(result.length).toBeLessThanOrEqual(300);
    expect(result.endsWith('…')).toBe(true);
  });

  it('clips an overlong message on a 400 response', () => {
    const long = `bad request: ${'y'.repeat(400)}`;

    const result = getErrorMessage({ status: 400, message: long });

    expect(result.startsWith('bad request: yyy')).toBe(true);
    expect(result.length).toBeLessThanOrEqual(200);
  });

  // useRide/book branch on the text of this message to show the Spanish
  // "fuera del área de servicio" toast, so it has to survive the round trip
  // through a ValidationError (an Error subclass carrying statusCode 400).
  it('preserves the message of a 400-status AppError', () => {
    const err = Object.assign(new Error('Dropoff location is outside the service area'), {
      code: 'VALIDATION_ERROR',
      statusCode: 400,
    });

    expect(getErrorMessage(err)).toBe('Dropoff location is outside the service area');
  });

  it('uses the localized generic message when a translator is provided', () => {
    const t = (key: string) => `t:${key}`;
    expect(getErrorMessage(null, t)).toBe('t:common:errors.generic');
    expect(getErrorMessage(new Error(''), t)).toBe('t:common:errors.generic');
  });

  // supabase-js/postgrest-js do NOT reject with a TypeError when the request
  // never reaches the server — they RESOLVE with this plain object. The
  // `err instanceof TypeError` branches therefore never fire for a Supabase
  // call, and without an explicit branch the raw English string reached the
  // user (verified against @supabase/postgrest-js dist/index.cjs).
  describe('Supabase transport failures (plain object, not a TypeError)', () => {
    it('maps the React Native shape to the friendly network message', () => {
      expect(
        getErrorMessage({
          message: 'TypeError: Network request failed',
          details: '',
          hint: '',
          code: '',
          status: 0,
        }),
      ).toBe(NETWORK_ES);
    });

    it('maps the browser shape', () => {
      expect(
        getErrorMessage({
          message: 'TypeError: Failed to fetch',
          details: '',
          hint: '',
          code: '',
          status: 0,
        }),
      ).toBe(NETWORK_ES);
    });

    it('maps a FetchError with no status field', () => {
      expect(
        getErrorMessage({ message: 'FetchError: request to ... failed', code: '' }),
      ).toBe(NETWORK_ES);
    });

    it('uses the translator when one is provided', () => {
      const t = (key: string) => `t:${key}`;
      expect(getErrorMessage({ message: 'TypeError: Network request failed', code: '', status: 0 }, t))
        .toBe('t:common:errors.network');
    });
  });

  describe('session_expired sentinel', () => {
    // Thrown by driverService.setOnlineStatus when the pre-check returns zero
    // rows AND there is no local session (anon fallback), so the raw sentinel
    // must never reach the UI.
    it('maps the sentinel thrown as an Error', () => {
      expect(getErrorMessage(new Error('session_expired'))).toBe(SESSION_ES);
    });

    it('maps the sentinel with a translator', () => {
      const t = (key: string) => `t:${key}`;
      expect(getErrorMessage(new Error('session_expired'), t)).toBe('t:common:errors.unauthorized');
    });
  });

  // Guard against the new branches swallowing unrelated errors.
  describe('does not over-match', () => {
    it('still surfaces a genuine trigger error verbatim', () => {
      const msg =
        'driver_has_no_active_vehicle_for_online: register an active vehicle before going online (driver d-1)';
      expect(getErrorMessage({ message: msg, code: 'P0001' })).toBe(msg);
    });

    it('still maps 401 to session expired', () => {
      expect(getErrorMessage({ status: 401, message: 'Unauthorized' })).toBe(SESSION_ES);
    });

    it('does not treat a business message mentioning the network as a transport failure', () => {
      const msg = 'No se pudo conectar al conductor';
      expect(getErrorMessage({ message: msg, code: 'P0001' })).toBe(msg);
    });

    it('keeps returning plain strings untouched', () => {
      expect(getErrorMessage('Algo salió mal')).toBe('Algo salió mal');
    });
  });

  describe('a city that is not active (TG-247)', () => {
    const cityRefusal = { code: 'CITY_NOT_ACTIVE', statusCode: 400, message: 'city_not_active' };

    it('reads as a sentence, never the raw server reason', () => {
      expect(getErrorMessage(cityRefusal)).toBe('Todavía no hay viajes en esta ciudad.');
    });

    it('uses the translator when given one', () => {
      const t = (key: string) => `t:${key}`;
      expect(getErrorMessage(cityRefusal, t)).toBe('t:common:errors.city_not_active');
    });
  });

  // 00816: the server says it only in Spanish.
  it('says in the language of the person that the service is off', () => {
    const off = { code: 'SERVICE_TYPE_INACTIVE', statusCode: 400, message: 'Este servicio no está disponible en este momento. Elige otro.' };
    expect(getErrorMessage(off)).toBe(off.message);
    expect(getErrorMessage(off, (key) => `t:${key}`)).toBe('t:common:errors.service_type_inactive');
  });

  // TG-390: PostgREST and Postgres answer in technical English. A person reads our own text; what
  // our functions RAISE is Spanish, says what to fix, and passes.
  describe("the server's own words", () => {
    const SERVER_ES = 'Error del servidor. Intenta más tarde.';
    it.each([
      ['PostgREST without its database', { code: 'PGRST002', message: 'Could not query the database for the schema cache. Retrying.' }],
      ['a function that is not there', { code: 'PGRST202', message: 'Could not find the function public.x without parameters in the schema cache' }],
      ['more than one row', { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' }],
      ['a statement timeout', { code: '57014', message: 'canceling statement due to statement timeout' }],
      ['a database shutting down', { code: '57P03', message: 'the database system is shutting down' }],
      ['no connections left', { code: '53300', message: 'sorry, too many clients already' }],
      ['a permission', { code: '42501', message: 'permission denied for function current_user_role' }],
      ['row-level security', { code: '42501', message: 'new row violates row-level security policy for table "driver_documents"' }],
      ['a CHECK', { code: '23514', message: 'new row for relation "vehicles" violates check constraint "vehicles_year_check"' }],
      ['only the text, rethrown by a service', new Error('Could not query the database for the schema cache. Retrying.')],
    ])('%s: never on screen', (_name, err) => {
      expect(getErrorMessage(err)).toBe(SERVER_ES);
      expect(getErrorMessage(err, (key) => `t:${key}`)).toBe('t:common:errors.server');
    });

    it.each([
      ['P0001', 'Toma la foto del paquete antes de empezar el envío.'],
      ['42501', 'Solo un super admin puede cambiar o borrar una zona con tarifa mínima.'],
      ['23514', 'Las partes de un viaje no pueden sumar más de 100 %.'],
    ])('keeps what our functions explain (%s)', (code, message) => {
      expect(getErrorMessage({ code, message })).toBe(message);
    });

    it('still says the session expired when PostgREST rejects the token', () => {
      expect(getErrorMessage({ code: 'PGRST303', message: 'JWT expired' })).toBe(SESSION_ES);
    });
  });

  // The keys of these texts did not exist: with a t, the person read "errors.network_error".
  it.each(['es', 'en', 'pt'])('every key it can ask for has a text in %s', (language) => {
    const common = JSON.parse(readFileSync(join(LOCALES_DIR, language, 'common.json'), 'utf8'));
    const asked = [
      null, '', new TypeError('Failed to fetch'), { status: 401 }, { status: 429 }, { status: 400 }, { status: 500 },
      { code: '', message: 'TypeError: Network request failed' }, new Error('session_expired'),
      { code: '23505', message: 'duplicate key value violates unique constraint "x"' }, { code: 'PGRST002', message: 'x' },
    ].map((err) => getErrorMessage(err, (key) => key));
    for (const key of asked) {
      expect(key).toMatch(/^common:/);
      const text = key.slice('common:'.length).split('.')
        .reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], common);
      expect(text, key).toEqual(expect.any(String));
    }
  });

  // TG-357: a trip over the longest ride priced says what to change, never the English reason.
  describe('RIDE_TOO_FAR', () => {
    const tooFar = { code: 'RIDE_TOO_FAR', statusCode: 400, message: 'whatever the server says', details: { max_km: 50 } };
    it('falls back to Spanish with the limit', () => {
      expect(getErrorMessage(tooFar)).toBe('El viaje mide más de 50 km, el máximo que hacemos. Cambia la recogida o el destino.');
    });
    it('is translated with the limit when a t is given', () => {
      const t = (key: string, opts?: Record<string, unknown>) => `t:${key}:${String(opts?.km)}`;
      expect(getErrorMessage(tooFar, t)).toBe('t:common:errors.ride_too_far:50');
    });
    // TG-397: its ends are close, the stops make it too long: changing the pickup would not help.
    it('says to change the stops when they are the cause', () => {
      const stops = { ...tooFar, details: { max_km: 50, cause: 'stops' } };
      const t = (key: string, opts?: Record<string, unknown>) => `t:${key}:${String(opts?.km)}`;
      expect(getErrorMessage(stops)).toBe('Con las paradas, el viaje mide más de 50 km, el máximo que hacemos. Quita una parada o elige otra más cercana.');
      expect(getErrorMessage(stops, t)).toBe('t:common:errors.ride_too_far_stops:50');
      expect(getErrorMessage({ ...tooFar, details: { max_km: 50, cause: 'ends' } }, t)).toBe('t:common:errors.ride_too_far:50');
    });
  });
});
