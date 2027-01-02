// TG-273: the request id of a company request. Each form keeps its own draft
// (corporateRequests.draft(owner)) for its whole life; localStorage keeps the
// recovery pointer under the draft owner's user id, shared by
// /empresas/registro and /profile/corporate, so a reload, the other route or
// another tab can find a request whose response was lost. Only the opaque id
// and a status are kept. navigator.locks serializes the pointer between tabs:
// a browser without it does not send (CORPORATE_REQUEST_KEY_LOCK_UNAVAILABLE).
// A storage that throws (private mode, blocked site data, full quota) stops
// the send too.
import {
  CORPORATE_REQUEST_KEY_CONFLICT,
  CORPORATE_REQUEST_KEY_CORRUPT,
  CORPORATE_REQUEST_KEY_LOCK_UNAVAILABLE,
  CORPORATE_REQUEST_KEY_STORAGE_FAILED,
  CORPORATE_REQUEST_SESSION_CHANGED,
  corporateRequestFlow,
  corporateRequestKeys,
  webLocks,
  type CorporateRequestKeyStore,
  type CorporateRequestOutcome,
} from '@tricigo/api';
import { getErrorMessage } from '@tricigo/utils';

/** Where the browser keeps the id of a request, for a fleet's too (TG-18). */
export const requestStore: CorporateRequestKeyStore = {
  getItem: (key) => window.localStorage.getItem(key),
  setItem: (key, value) => window.localStorage.setItem(key, value),
  removeItem: (key) => window.localStorage.removeItem(key),
};

export const corporateRequests = corporateRequestFlow(corporateRequestKeys(requestStore, webLocks()));

/** Why a request was not sent, or null for any other failure. */
export function notSentKey(err: unknown): string | null {
  const code = (err as { code?: string } | null)?.code;
  if (code === CORPORATE_REQUEST_SESSION_CHANGED) return 'web:corporate_request.session_changed';
  if (code === CORPORATE_REQUEST_KEY_STORAGE_FAILED) return 'web:corporate_request.storage_failed';
  if (code === CORPORATE_REQUEST_KEY_CORRUPT) return 'web:corporate_request.storage_corrupt';
  if (code === CORPORATE_REQUEST_KEY_LOCK_UNAVAILABLE) return 'web:corporate_request.lock_unavailable';
  return null;
}

/** The text of a failed company request, for both web routes. */
export function requestErrorText(err: unknown, t: (key: string) => string): string {
  const notSent = notSentKey(err);
  if (notSent) return t(notSent);
  const code = (err as { code?: string } | null)?.code;
  if (code === CORPORATE_REQUEST_KEY_CONFLICT) return t('web:corporate_request.request_changed');
  return getErrorMessage(err);
}

/** Keys (web namespace) of the confirmation of a request, from what the server has. */
export function requestResultKeys(outcome: CorporateRequestOutcome): { titleKey: string; descKey: string; noteKey: string | null } {
  const byStatus = outcome.status === 'approved'
    ? { titleKey: 'web:corporate_request.result_title_approved', descKey: 'web:corporate_request.result_approved_desc' }
    : outcome.status === 'rejected'
      ? { titleKey: 'web:corporate_request.result_title_rejected', descKey: 'web:corporate_request.result_rejected_desc' }
      : { titleKey: 'web:corporate_request.result_title_pending', descKey: 'web:corporate_request.result_pending_desc' };
  return {
    ...byStatus,
    noteKey: outcome.kind === 'conflict'
      ? 'web:corporate_request.result_conflict_note'
      : outcome.kind === 'recovered'
        ? 'web:corporate_request.result_recovered_note'
        : null,
  };
}
