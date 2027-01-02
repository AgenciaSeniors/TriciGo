/**
 * Shorten a message to fit a toast without losing the reason.
 *
 * The length caps below used to DROP anything longer, which turned every
 * verbose error into "Error inesperado" — no reason on screen and none in the
 * logs the user can reach. A rider outside Cuba tapping "Solicitar" hit exactly
 * that: Zod rejected all four coordinates with a 264-char message that was
 * thrown away. Clip for display; never discard.
 */
function clip(message: string, max: number): string {
  return message.length <= max ? message : `${message.slice(0, max - 1)}…`;
}

/** PostgREST's own errors, and the SQLSTATE classes of a database that is down, full or out of time. */
const SERVER_CODE = /^(?:PGRST\d+|(?:08|53|57|58)[0-9A-Z]{3})$/;
/**
 * The same in words, for a service that rethrows only the message, and Postgres refusing a query.
 * `server_unavailable` is ours: the shared fetch (@tricigo/api) puts it before what a gateway says.
 */
const SERVER_WORDS = /server_unavailable|schema cache|JSON object requested|canceling statement|permission denied for |violates (?:row-level security|check constraint|foreign key|not-null|exclusion)/;

/**
 * TG-390: technical English a person cannot use ("Could not query the database for the schema
 * cache"). What our own functions RAISE is Spanish and says what to fix: that one is shown.
 */
function isServerText({ code, context }: Record<string, unknown>, message: string): boolean {
  // An Edge Function that did not answer: supabase-js keeps the answer there, and no status.
  const status = (context as { status?: unknown } | null | undefined)?.status;
  return (typeof status === 'number' && status >= 500)
    || (typeof code === 'string' && SERVER_CODE.test(code)) || SERVER_WORDS.test(message);
}

/**
 * Extract a user-friendly error message from any error object.
 * Distinguishes network errors, auth errors, validation errors, and server errors.
 * Handles: Error instances, string errors, objects with message property,
 * null/undefined, and any other unknown types.
 *
 * @param err - The error to extract a message from
 * @param t - Optional i18n translation function. When provided, returns localized
 *            error messages. Its keys name the `common` namespace, so any screen's t works.
 *            Falls back to Spanish when not provided.
 */
export function getErrorMessage(err: unknown, t?: (key: string, opts?: Record<string, unknown>) => string): string {
  // Null / undefined / falsy
  if (!err) return t ? t('common:errors.generic') : 'Error inesperado. Intenta de nuevo.';

  // Plain string errors
  if (typeof err === 'string') {
    return err.length > 0
      ? clip(err, 300)
      : t ? t('common:errors.generic') : 'Error inesperado. Intenta de nuevo.';
  }

  // Network errors (no internet)
  if (err instanceof TypeError && err.message === 'Failed to fetch') {
    return t ? t('common:errors.network') : 'Sin conexión a internet. Verifica tu red e intenta de nuevo.';
  }
  if (err instanceof TypeError && err.message?.includes('Network request failed')) {
    return t ? t('common:errors.network') : 'Sin conexión a internet. Verifica tu red e intenta de nuevo.';
  }

  // Supabase/API errors with status codes
  if (typeof err === 'object' && err !== null) {
    const e = err as Record<string, unknown>;

    // TG-247: createRide's CITY_NOT_ACTIVE (00238) is a sentence for the
    // rider, never the raw server reason.
    if (e.code === 'CITY_NOT_ACTIVE') {
      return t ? t('common:errors.city_not_active') : 'Todavía no hay viajes en esta ciudad.';
    }

    // TG-357: getLocalFareEstimate's RIDE_TOO_FAR, a trip longer than the
    // longest ride TriciGo prices. Never the server's own wording.
    if (e.code === 'RIDE_TOO_FAR') {
      const details = e.details as { max_km?: unknown; cause?: unknown } | undefined;
      const km = typeof details?.max_km === 'number' ? details.max_km : 50;
      // TG-397: its ends are close enough, the stops make it too long.
      if (details?.cause === 'stops') {
        return t
          ? t('common:errors.ride_too_far_stops', { km })
          : `Con las paradas, el viaje mide más de ${km} km, el máximo que hacemos. Quita una parada o elige otra más cercana.`;
      }
      return t
        ? t('common:errors.ride_too_far', { km })
        : `El viaje mide más de ${km} km, el máximo que hacemos. Cambia la recogida o el destino.`;
    }

    // TG-89: the server did not answer what a stop round the bay costs.
    if (e.code === 'STOPS_PRICE_UNAVAILABLE') {
      return t ? t('common:errors.stops_price_unavailable') : 'No pudimos calcular cuánto cuesta la parada. Inténtalo de nuevo.';
    }

    // createRide's SERVICE_TYPE_INACTIVE (00816): the server says it only in Spanish.
    if (e.code === 'SERVICE_TYPE_INACTIVE') {
      return t ? t('common:errors.service_type_inactive') : 'Este servicio no está disponible en este momento. Elige otro.';
    }

    // createRechargeIntent: why a card payment did not start.
    switch (e.code) {
      case 'RECHARGE_TIMEOUT':
        return t ? t('common:errors.recharge_timeout') : 'La conexión tardó demasiado. Verifica tu red e intenta de nuevo.';
      case 'RECHARGE_LIMIT':
        return t ? t('common:errors.recharge_limit') : 'Pasaste el límite de recargas. Inténtalo más tarde.';
      case 'RECHARGE_RATE_UNAVAILABLE':
        return t ? t('common:errors.recharge_rate_unavailable') : 'Ahora no tenemos el cambio del dólar al día. Inténtalo más tarde.';
      case 'RECHARGE_COMPANY_NOT_ALLOWED':
        return t ? t('common:errors.recharge_company_not_allowed') : 'No puedes recargar esta empresa. Habla con quien la administra o escribe a soporte.';
      case 'region_unsupported':
        return t ? t('common:errors.card_region') : 'No se puede pagar con tarjeta desde tu país. Pídele a alguien fuera de Cuba que haga el pago.';
    }

    // HTTP status-based errors
    const status = e.status ?? e.statusCode ?? (e.code === 'PGRST301' ? 401 : undefined);
    if (status === 401 || status === 403) {
      return t ? t('common:errors.unauthorized') : 'Sesión expirada. Inicia sesión de nuevo.';
    }
    if (status === 429) {
      return t ? t('common:ui.error_state.rate_limited') : 'Demasiados intentos. Espera un momento e intenta de nuevo.';
    }
    if (status === 400) {
      // Try to extract server message
      const msg = e.message ?? e.error_description ?? e.msg;
      if (typeof msg === 'string' && msg.length > 0) return clip(msg, 200);
      return t ? t('common:errors.generic') : 'Datos inválidos. Revisa la información e intenta de nuevo.';
    }
    if (typeof status === 'number' && status >= 500) {
      return t ? t('common:errors.server') : 'Error del servidor. Intenta más tarde.';
    }

    if (e.code === 'RECHARGE_NOT_STARTED') {
      return t ? t('common:errors.recharge_not_started') : 'No pudimos abrir el pago. Inténtalo de nuevo en unos minutos.';
    }

    // Transport failure. supabase-js/postgrest-js do NOT reject with a
    // TypeError when the request never reaches the server: they RESOLVE with a
    // plain object { message: 'TypeError: Network request failed', details,
    // hint, code: '', status: 0 }. The `err instanceof TypeError` branches
    // above therefore never fire for a Supabase call, and this object would
    // otherwise fall through to the generic `return e.message` below and show
    // a raw English string to the user.
    if (
      status === 0 ||
      (e.code === '' &&
        typeof e.message === 'string' &&
        /Network request failed|Failed to fetch|FetchError/.test(e.message))
    ) {
      return t ? t('common:errors.network') : 'Sin conexión a internet. Verifica tu red e intenta de nuevo.';
    }

    // Supabase error format
    if (typeof e.message === 'string') {
      // Sentinel thrown by services that detect a missing local session (see
      // driverService.setOnlineStatus). Mapped here so the raw sentinel never
      // reaches the UI.
      if (e.message === 'session_expired') {
        return t ? t('common:errors.unauthorized') : 'Sesión expirada. Inicia sesión de nuevo.';
      }
      if (e.message.includes('JWT expired') || e.message.includes('token is expired')) {
        return t ? t('common:errors.unauthorized') : 'Sesión expirada. Inicia sesión de nuevo.';
      }
      if (e.message.includes('duplicate key') || e.message.includes('already exists')) {
        return t ? t('common:errors.duplicate_record') : 'Este registro ya existe.';
      }
      if (isServerText(e, e.message)) {
        return t ? t('common:errors.server') : 'Error del servidor. Intenta más tarde.';
      }
      if (e.message.length > 0) return clip(e.message, 200);
    }

    // Objects with error_description (OAuth-style errors)
    if (typeof e.error_description === 'string' && e.error_description.length > 0) {
      return clip(e.error_description, 200);
    }

    // Objects with error property as string
    if (typeof e.error === 'string' && e.error.length > 0) {
      return clip(e.error, 200);
    }
  }

  if (err instanceof Error) {
    if (err.message.includes('fetch') || err.message.includes('network')) {
      return t ? t('common:errors.network') : 'Sin conexión a internet. Verifica tu red e intenta de nuevo.';
    }
    if (err.message.length > 0) return clip(err.message, 200);
  }

  return t ? t('common:errors.generic') : 'Error inesperado. Intenta de nuevo.';
}
