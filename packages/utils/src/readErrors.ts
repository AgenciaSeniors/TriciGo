import { getErrorMessage } from './errors';
import { logger } from './logger';

/** The causes of a failed read that say something useful to the person, by the key getErrorMessage gives them. */
const CAUSES: Record<string, string> = {
  'errors.network_error': 'common:ui.error_state.no_connection',
  'errors.session_expired': 'common:ui.error_state.session_expired',
  'errors.rate_limited': 'common:ui.error_state.rate_limited',
};

/**
 * What a screen says when its read fails: a key of `common`, so the text follows the app language
 * (TG-390). Never the server's own words: PostgREST answers in technical English and without an
 * HTTP status, so getErrorMessage has nothing to recognise and returns them as they came
 * ("Could not query the database for the schema cache").
 *
 * `read` names what was being read. The log gets that and the code, never the message: a
 * server message can quote a person's own data, and in production the log travels to Sentry.
 *
 * Only for reads. A rejected write keeps getErrorMessage: there the server explains in Spanish
 * what to fix.
 */
export function readErrorKey(err: unknown, read: string): string {
  const { code, status } = (typeof err === 'object' && err !== null ? err : {}) as { code?: unknown; status?: unknown };
  const cause = CAUSES[getErrorMessage(err, (key) => key)];
  logger.warn('[read] failed', { read, code: safeCode(code) ?? safeCode(status) ?? 'none', cause: cause?.split('.').pop() ?? 'unknown' });
  return cause ?? 'common:ui.error_state.description';
}

/** A SQLSTATE, a PGRST code or an HTTP status. Anything longer is text, and text stays out. */
function safeCode(value: unknown): string | undefined {
  const text = String(value ?? '');
  return /^[A-Za-z0-9_]{1,24}$/.test(text) ? text : undefined;
}
