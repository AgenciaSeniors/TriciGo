import { isDocumentLockedError } from '@tricigo/api';
import { getErrorMessage } from '@tricigo/utils';

type Translate = (key: string, opts?: Record<string, unknown>) => string;

/**
 * The message for a driver document upload that failed. getErrorMessage shows the error's own text,
 * which for a refused document (storage-upload's 409 document_locked, TG-25) is Spanish whatever
 * the app's language: this one is translated. `tc` is the caller's t; the key names its namespace.
 */
export function documentUploadErrorMessage(err: unknown, tc: Translate): string {
  if (isDocumentLockedError(err)) {
    return tc('common:errors.document_locked', { defaultValue: (err as Error).message });
  }
  return getErrorMessage(err);
}
