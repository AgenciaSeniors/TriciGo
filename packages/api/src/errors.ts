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

/**
 * TG-357: getLocalFareEstimate refused a trip longer than the longest ride TriciGo prices
 * (RIDE_CONFIG.MAX_DISTANCE_M). Trying again cannot change it; getErrorMessage says what to change.
 */
export function isRideTooFarError(err: unknown): boolean {
  return err instanceof AppError && err.code === 'RIDE_TOO_FAR';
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
