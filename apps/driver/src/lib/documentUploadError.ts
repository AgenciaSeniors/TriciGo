import { isDocumentLockedError, isUploadFailedError } from '@tricigo/api';
import { getErrorMessage } from '@tricigo/utils';

type Translate = (key: string, opts?: Record<string, unknown>) => string;

/** Native upload failures can be wrapped by the transport in context or cause. */
export function isMissingUploadFileError(err: unknown): boolean {
  const pending: unknown[] = [err];
  const seen = new Set<unknown>();
  while (pending.length > 0) {
    const value = pending.pop();
    if (typeof value === 'string' && /\bENOENT\b|FileNotFoundException|no such file/i.test(value)) return true;
    if (!value || typeof value !== 'object' || seen.has(value)) continue;
    seen.add(value);
    const error = value as Record<string, unknown>;
    pending.push(error.message, error.code, error.cause, error.context);
  }
  return false;
}

/**
 * The message for a driver document upload that failed. getErrorMessage shows the error's own text,
 * which for a refused document (storage-upload's 409 document_locked, TG-25) is Spanish whatever
 * the app's language: this one is translated. `tc` is the caller's t; the key names its namespace.
 */
export function documentUploadErrorMessage(err: unknown, tc: Translate): string {
  if (isMissingUploadFileError(err)) {
    return tc('driver:errors.upload_file_missing');
  }
  if (isDocumentLockedError(err)) {
    return tc('common:errors.document_locked', { defaultValue: (err as Error).message });
  }
  // TG-357: storage-upload did not take it; never the transport's own text.
  if (isUploadFailedError(err)) {
    return tc('common:errors.upload_failed');
  }
  return getErrorMessage(err);
}
