import { AppError } from '@tricigo/api';

/**
 * Whether the error is the server saying that it did not do it. An error of the database undoes all of
 * it, except the ones that say that the connection went away: those do not know how it ended (classes 08
 * and 57P, and 40003). PGRST1 to PGRST3 stop before running anything, and so do 000, 002 and 003:
 * PostgREST got no connection to the database. 001 lost the one it had. A lost network, our timeout and a
 * gateway that got tired carry no code: nobody knows, and doing it again can do it twice.
 *
 * Our own errors come after an answer, or instead of asking; the one of a lost network has status 0.
 */
export function serverRefused(err: unknown): boolean {
  if (err instanceof AppError) return err.statusCode !== 0;
  const code = (err as { code?: unknown } | null)?.code;
  if (typeof code !== 'string') return false;
  return /^PGRST(00[023]|[1-3])/.test(code) || (/^[0-9A-Z]{5}$/.test(code) && !/^(08|57P|40003)/.test(code));
}
