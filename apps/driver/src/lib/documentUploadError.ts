import { isDocumentLockedError, uploadFailureKind, UPLOAD_MAX_MB } from '@tricigo/api';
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
 * TG-357: the message for an upload storage-upload did not take, never the transport's own text
 * («Edge Function returned a non-2xx status code»). Each kind says what fixes it: only a
 * connection failure is worth sending the same file again. Null for any other error.
 */
export function uploadFailedText(err: unknown, tc: Translate): string | null {
  switch (uploadFailureKind(err)) {
    case 'too_large': return tc('common:errors.upload_too_large', { mb: UPLOAD_MAX_MB });
    case 'unsupported_type': return tc('common:errors.upload_unsupported_type');
    case 'refused': return tc('common:errors.upload_refused');
    case 'connection': return tc('common:errors.upload_failed');
    default: return null;
  }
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
  return uploadFailedText(err, tc) ?? getErrorMessage(err);
}
