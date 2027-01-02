// ============================================================
// TriciGo — Storage upload helper (RN-safe, Edge-Function-routed)
// ============================================================

import { getSupabaseClient } from '../client';
import { AppError } from '../errors';

/**
 * storage-upload refuses a driver-docs/ path a driver_documents row already points at (TG-25):
 * the file stays the one the admin reviewed. uploadDocument names every upload anew, so uploading
 * again from the screen writes a new path and goes through.
 */
const DOCUMENT_LOCKED_MESSAGE =
  'Este archivo ya está registrado y no se puede reemplazar. Vuelve a subir el documento.';

/**
 * Whether an upload failed because storage-upload refused a driver document a row already points
 * at. The error's message is Spanish, for callers without i18n; screens show the translated
 * `common:errors.document_locked` instead.
 */
export function isDocumentLockedError(err: unknown): boolean {
  return err instanceof AppError && err.code === 'DOCUMENT_LOCKED';
}

const SAFE_NAME_MAX = 120;

/**
 * A file name that is safe as the last segment of a storage key. storage-upload refuses a key the
 * request URL would rewrite (`?`, `#`, `%`, control characters, `.`/`..`, whitespace at an edge:
 * supabase/functions/_shared/storage-path.ts), and a picker's name can carry any of them. Keeps
 * letters, digits, `.`, `_` and `-` of the trimmed name, turns every other run into `_`, collapses
 * dot runs and drops leading dots and underscores. Never empty; at most 120 characters, keeping the end, where the
 * extension is. Callers keep the original name in their own rows (file_name).
 */
export function storageSafeFileName(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/\.{2,}/g, '.');
  // Cut first, then drop what may now lead: the rules hold for what is returned.
  const safe = cleaned.slice(-SAFE_NAME_MAX).replace(/^[._]+/, '');
  return /[A-Za-z0-9]/.test(safe) ? safe : 'archivo';
}

/**
 * Upload a local file (native `file://`, `content://`, or `ph://` URI on RN)
 * to a Supabase Storage bucket via the `storage-upload` Edge Function.
 *
 * WHY an Edge Function and not a direct `supabase.storage.from().upload()`:
 * since the publishable-key (`sb_publishable_`) migration, the Storage service
 * rejects the session's user JWT (treats the request as `anon`), so the
 * `authenticated`-only Storage RLS INSERT policies fail with "new row violates
 * row-level security policy" — even though PostgREST + gotrue validate the same
 * token fine. (Same root cause + fix as the delivery photo, PR #430.) The
 * `storage-upload` EF authenticates the caller via gotrue, enforces a strict
 * per-bucket authorization that mirrors each bucket's RLS, then uploads with the
 * service-role key. `supabase.functions.invoke` attaches the session JWT — the
 * same path the other working EFs use on mobile.
 *
 * WHY FormData with the RN file descriptor `{ uri, name, type }`:
 * on React Native `fetch(uri)` does NOT support the `file://`/`content://`/`ph://`
 * schemes, so `await fetch(uri).blob()` throws "Network request failed". FormData
 * with the descriptor is the canonical RN-safe path. (A web page holds a Blob:
 * uploadFileFromBlob below. The avatar crop and the dispute evidence still
 * invoke the EF directly.)
 *
 * Callers are otherwise unchanged: they still build the storagePath, then call
 * `getPublicUrl` (pure client-side) and write their own DB row via PostgREST
 * afterward (PostgREST validates the JWT fine — only Storage was broken).
 *
 * WHY a timeout + retry (Cuban connectivity):
 * `supabase.functions.invoke` has no timeout unless one is passed, and the
 * client's fetch backstop (makeTimeoutFetch) only gives up after 120 s. On a
 * flaky edge/3G link that is a long spinner users perceive as a freeze ("se
 * bloquea"). We race each attempt against a 45 s timeout so a stalled upload
 * becomes a clear, surfaced error, and we auto-retry once on a
 * timeout/network-class failure (the common transient case in Cuba).
 * A real denial (forbidden/too_large/etc. — a `{ error }` body) is NOT retried.
 * The path is fixed for the whole call, which is why `upsert` is required.
 * With upsert (avatar, selfie, dispute evidence) a retry rewrites the object
 * the first attempt may have written. Without it, a retry after a first attempt
 * that did land fails with 409. Driver documents are the exception:
 * storage-upload writes them create-only whatever the flag says, and answers a
 * retry that finds what its first attempt saved with success (TG-25).
 *
 * Throws on failure (gateway error, timeout, or an `{ error }` body from the EF).
 */

/** Hard ceiling for a single upload attempt. Cuban 3G is slow but a compressed
 *  image is ~150–400 KB, so 45s is generous while still bounding the hang. */
const UPLOAD_TIMEOUT_MS = 45_000;
/** Total attempts (1 initial + retries) on a timeout/network-class failure. */
const UPLOAD_MAX_ATTEMPTS = 2;
/** Backoff before the retry. */
const UPLOAD_RETRY_DELAY_MS = 2_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * TG-357: an upload storage-upload did not take (an Edge Function answer that is not 2xx, a
 * gateway error, a timeout). The message keeps the transport's text for logs; screens show a
 * translated "could not upload" text, never this message (supabase-js says "Edge Function
 * returned a non-2xx status code"). `reason` is the function's `{ error }` code, when it sent one.
 */
export class UploadFailedError extends Error {
  readonly code = 'UPLOAD_FAILED';
  constructor(message: string, public readonly reason?: string, public readonly status?: number) {
    super(message);
    this.name = 'UploadFailedError';
  }
}

/** Whether an upload failed in storage-upload (see UploadFailedError). */
export function isUploadFailedError(err: unknown): boolean {
  return err instanceof UploadFailedError;
}

/** storage-upload's size cap (MAX_BYTES in supabase/functions/storage-upload/index.ts). */
export const UPLOAD_MAX_MB = 15;

/**
 * TG-357 (review R1): what the person can do about an upload that failed. Sending the same
 * file again fixes neither a file that is too big nor one in a format the bucket refuses,
 * so only `connection` asks to check the connection and try again:
 *  - `too_large`: HTTP 413, from storage-upload (file_too_large) or the gateway.
 *  - `unsupported_type`: HTTP 415 (unsupported_media_type).
 *  - `connection`: no answer, a timeout, a network failure or a 5xx.
 *  - `refused`: any other answer (4xx) the function gave on purpose.
 * Null for an error that is not an upload failure.
 */
export type UploadFailureKind = 'too_large' | 'unsupported_type' | 'connection' | 'refused';

export function uploadFailureKind(err: unknown): UploadFailureKind | null {
  if (!(err instanceof UploadFailedError)) return null;
  const status = err.status;
  if (status === 413 || err.reason === 'file_too_large') return 'too_large';
  if (status === 415 || err.reason === 'unsupported_media_type') return 'unsupported_type';
  if (err instanceof UploadTransientError || status === undefined || status >= 500) return 'connection';
  return 'refused';
}

/** Marks an error as a transient timeout/network failure worth retrying. */
class UploadTransientError extends UploadFailedError {}

export function uploadFileFromUri(bucket: string, storagePath: string, uri: string, opts: UploadOptions): Promise<void> {
  const file = { uri, name: opts.fileName, type: opts.mimeType ?? 'image/jpeg' } as unknown as Blob;
  return uploadFile(bucket, storagePath, (form) => form.append('file', file), opts);
}

/**
 * uploadFileFromUri for a browser, which already holds the bytes: the same
 * timeout, the same retry and the same errors. For the web pages (TG-18).
 */
export function uploadFileFromBlob(bucket: string, storagePath: string, blob: Blob, opts: UploadOptions): Promise<void> {
  return uploadFile(bucket, storagePath, (form) => form.append('file', blob, opts.fileName), opts);
}

interface UploadOptions {
  fileName: string;
  mimeType?: string;
  /** No default: a retry reuses the path, so without upsert it fails with
   *  409 when the first attempt did land. */
  upsert: boolean;
}

async function uploadFile(
  bucket: string,
  storagePath: string,
  appendFile: (form: FormData) => void,
  opts: UploadOptions,
): Promise<void> {
  const supabase = getSupabaseClient();

  let lastError: unknown;
  for (let attempt = 1; attempt <= UPLOAD_MAX_ATTEMPTS; attempt++) {
    // Rebuild FormData per attempt — a FormData body can only be consumed once.
    const formData = new FormData();
    appendFile(formData);
    formData.append('bucket', bucket);
    formData.append('path', storagePath);
    formData.append('upsert', String(opts.upsert));
    if (opts.mimeType) formData.append('contentType', opts.mimeType);

    try {
      await invokeStorageUpload(supabase, formData);
      return;
    } catch (err) {
      lastError = err;
      // Only timeouts/network blips are retried; a real EF denial is final.
      if (err instanceof UploadTransientError && attempt < UPLOAD_MAX_ATTEMPTS) {
        await sleep(UPLOAD_RETRY_DELAY_MS);
        continue;
      }
      throw err;
    }
  }
  // Unreachable (loop either returns or throws), but keeps the type checker happy.
  throw lastError instanceof Error ? lastError : new Error('upload_failed');
}

/**
 * One invoke attempt, raced against a hard timeout. Resolves on success; throws
 * `UploadTransientError` on a timeout (retryable) and a plain `Error` on a real
 * EF/gateway failure (not retryable). A timeout also aborts the attempt's
 * request: functions-js `invoke` (2.99.1) passes the signal on to fetch, so the
 * abandoned upload stops sharing a slow link with the retry. Aborting cannot
 * tell whether the Edge Function already received the whole body and saved the
 * file, so the retry still needs upsert.
 */
async function invokeStorageUpload(
  supabase: ReturnType<typeof getSupabaseClient>,
  formData: FormData,
): Promise<void> {
  const controller = new AbortController();
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      // Reject first: the race has to settle as a timeout before the abort can
      // settle the invoke with a fetch error.
      reject(new UploadTransientError('upload_timeout'));
      controller.abort();
    }, UPLOAD_TIMEOUT_MS);
  });

  try {
    const { data, error } = await Promise.race([
      supabase.functions.invoke('storage-upload', { body: formData, signal: controller.signal }),
      timeout,
    ]);
    if (error) {
      // On a non-2xx the EF returns { error, reason } (e.g. `db_error` for a
      // transient DB/connection blip vs a bare `forbidden` for a real denial).
      // supabase-js sets `error` (FunctionsHttpError) with the parsed body in
      // `error.context` — pull it out so the real cause reaches the UI instead of
      // the opaque "Edge Function returned a non-2xx status code". Best-effort:
      // gateway-level errors have no JSON body, so fall back to error.message.
      let detail = error.message;
      const context = (error as { context?: Response }).context;
      const status = typeof context?.status === 'number' ? context.status : undefined;
      let hasJsonBody = false;
      let code: unknown;
      try {
        const body = await context?.json?.();
        if (body?.error) {
          hasJsonBody = true;
          code = body.error;
          detail = body.reason ? `${body.error}: ${body.reason}` : body.error;
        }
      } catch {
        /* no JSON body — keep error.message */
      }
      if (code === 'document_locked') {
        throw new AppError(DOCUMENT_LOCKED_MESSAGE, 'DOCUMENT_LOCKED', 409);
      }
      // A structured `{ error }` body is a deliberate EF response (denial /
      // validation) → final. A bodyless FunctionsFetchError is a network-level
      // failure (DNS/TLS/connection reset on a bad link) → retryable.
      if (!hasJsonBody && /FunctionsFetchError|fetch|network/i.test(error.name ?? '')) {
        throw Object.assign(new UploadTransientError(detail), { cause: error });
      }
      throw Object.assign(new UploadFailedError(detail, typeof code === 'string' ? code : undefined, status), { cause: error });
    }
    const errBody = (data as { error?: string } | null)?.error;
    if (errBody) throw new UploadFailedError(String(errBody), String(errBody));
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}
