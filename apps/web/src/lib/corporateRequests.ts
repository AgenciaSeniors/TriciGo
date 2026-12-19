// TG-273: the request id of a company request lives in localStorage, under the
// draft owner's user id, shared by /empresas/registro and /profile/corporate,
// so a retry after a lost response, a reload or the other route sends the same
// id (00793). Only the opaque id and a status are kept. A storage that throws
// (private mode, blocked site data, full quota) stops the send.
import {
  CORPORATE_REQUEST_KEY_CONFLICT,
  CORPORATE_REQUEST_KEY_STORAGE_FAILED,
  CORPORATE_REQUEST_SESSION_CHANGED,
  corporateRequestFlow,
  corporateRequestKeys,
} from '@tricigo/api';
import { getErrorMessage } from '@tricigo/utils';

export const corporateRequests = corporateRequestFlow(
  corporateRequestKeys({
    getItem: (key) => window.localStorage.getItem(key),
    setItem: (key, value) => window.localStorage.setItem(key, value),
    removeItem: (key) => window.localStorage.removeItem(key),
  }),
);

/** The text of a failed company request, for both web routes. */
export function requestErrorText(err: unknown, t: (key: string) => string): string {
  const code = (err as { code?: string } | null)?.code;
  if (code === CORPORATE_REQUEST_SESSION_CHANGED) return t('web:corporate_request.session_changed');
  if (code === CORPORATE_REQUEST_KEY_STORAGE_FAILED) return t('web:corporate_request.storage_failed');
  if (code === CORPORATE_REQUEST_KEY_CONFLICT) return t('web:corporate_request.request_changed');
  return getErrorMessage(err);
}
