// ============================================================
// TriciGo — Typed Error Classes
// Structured errors with codes and HTTP status for consistent
// error handling across the API layer.
// ============================================================

export class AppError extends Error {
  constructor(
    message: string,
    public code: string,
    public statusCode: number = 400,
    public details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(message, 'VALIDATION_ERROR', 400, details);
    this.name = 'ValidationError';
  }
}

export class NotFoundError extends AppError {
  constructor(resource: string, id?: string) {
    super(
      id ? `${resource} with id ${id} not found` : `${resource} not found`,
      'NOT_FOUND',
      404,
    );
    this.name = 'NotFoundError';
  }
}

export class AuthError extends AppError {
  constructor(message = 'Not authenticated') {
    super(message, 'AUTH_ERROR', 401);
    this.name = 'AuthError';
  }
}

/**
 * The request never reached the server (no internet, or the session could not
 * be renewed for lack of one). Status 0 is what getErrorMessage
 * (@tricigo/utils) reads as "Sin conexión a internet" — never as an expired
 * session, which is what a missing network looked like before TG-91.
 */
export class NetworkError extends AppError {
  constructor(message = 'Network request failed') {
    super(message, 'NETWORK_ERROR', 0);
    this.name = 'NetworkError';
  }
}

/**
 * A PostgREST call that never reached the server. postgrest-js does not
 * reject then: it resolves with `{ code: '', message: 'TypeError: Network
 * request failed' }` (or `AbortError` for our timeout, `Failed to fetch` on
 * the web).
 */
export function isPostgrestTransportError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error || error.code) return false;
  return /Network request failed|Failed to fetch|Load failed|NetworkError|AbortError|FetchError/i.test(error.message ?? '');
}

/** The gateway answers because nobody does behind it: 502 to 504, and Cloudflare's 520 to 527. */
export const isGatewayStatus = (status: number): boolean =>
  (status >= 502 && status <= 504) || (status >= 520 && status <= 527);

/**
 * The API could not run the call: PostgREST without its database (PGRST000 to PGRST003) or a gateway
 * with no answer from it (502 to 504, Cloudflare's 520 to 527). Or the database stopped the call:
 * out of time (57014), shutting down (57P) or out of room (53). Not a refusal of the action.
 */
export function isServerUnavailable(error: { code?: string }, status: number | undefined): boolean {
  if (/^(PGRST00[0-3]|57014|57P\d\d|53\d{3})$/.test(error.code ?? '')) return true;
  return status !== undefined && isGatewayStatus(status);
}

/** PostgREST did not take the token (expired, or not decoded). The caller is not known, so it refused nothing. */
export const isTokenRefused = (error: { code?: string }) => error.code === 'PGRST301' || error.code === 'PGRST303';

/**
 * TG-357: getLocalFareEstimate refused a trip longer than the longest ride TriciGo prices
 * (RIDE_CONFIG.MAX_DISTANCE_M). Trying again cannot change it; getErrorMessage says what to change.
 */
export function isRideTooFarError(err: unknown): boolean {
  return err instanceof AppError && err.code === 'RIDE_TOO_FAR';
}

/**
 * TG-100: getLocalFareEstimate found no active price configuration for the service: it cannot be
 * requested now, whatever it cost a moment ago. Not a passing failure (network, server).
 */
export function isServiceNotPricedError(err: unknown): boolean {
  return err instanceof AppError && err.code === 'SERVICE_NOT_PRICED';
}

/**
 * For an error of saving a ride or a stop: the server says that the company does not pay it (its
 * cap, its budget, its balance, a rider who is no longer its employee; 00625, 00834). The message
 * is the server's Spanish sentence for the rider. createRide's own check before sending has other
 * codes (corporatePreCheckRejection), and this is false for them.
 */
export function isRideRefusedByCompany(err: unknown): err is AppError {
  return err instanceof AppError && err.code.startsWith('CORPORATE_');
}

export class ForbiddenError extends AppError {
  constructor(message = 'Access denied') {
    super(message, 'FORBIDDEN', 403);
    this.name = 'ForbiddenError';
  }
}
