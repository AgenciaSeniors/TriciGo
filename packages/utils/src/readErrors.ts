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
 * ("Could not query the database for the schema cache"). Those go to the log.
 *
 * Only for reads. A rejected write keeps getErrorMessage: there the server explains in Spanish
 * what to fix.
 */
export function readErrorKey(err: unknown): string {
  const { code, message } = (typeof err === 'object' && err !== null ? err : {}) as { code?: unknown; message?: unknown };
  logger.warn('[read] failed', { code: String(code ?? ''), message: String(message ?? err).slice(0, 200) });
  return CAUSES[getErrorMessage(err, (key) => key)] ?? 'common:ui.error_state.description';
}
