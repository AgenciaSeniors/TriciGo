import { describe, it, expect, expectTypeOf, vi, beforeEach, assert } from 'vitest';
import { createClient, FunctionsFetchError } from '@supabase/supabase-js';

// uploadFileFromUri routes the upload through the `storage-upload` Edge Function
// (service-role) via `functions.invoke`, NOT a direct `supabase.storage.upload()`
// — since the publishable-key migration the Storage service rejects the user JWT
// (treats it as anon). See _storage-upload.ts / PR #430/#432.
const mockFunctionsInvoke = vi.fn();
const mockSupabase = { functions: { invoke: mockFunctionsInvoke } };

vi.mock('../../client', () => ({
  getSupabaseClient: () => mockSupabase,
}));

// Import after the mock is set up.
import { storageSafeFileName, uploadFileFromUri } from '../_storage-upload';
import { AppError } from '../../errors';
import { getErrorMessage } from '@tricigo/utils';

// storage-upload refuses a key the request URL would rewrite (supabase/functions/_shared/
// storage-path.ts). A picker's file name can carry any of those characters, so the services build
// the key's last segment with storageSafeFileName and keep the original name in their own rows.
describe('storageSafeFileName', () => {
  it.each([
    ['licencia.jpg', 'licencia.jpg'],
    ['IMG_1234.HEIC', 'IMG_1234.HEIC'],
    ['national_id-1760000000000.jpg', 'national_id-1760000000000.jpg'],
    ['Mi carnet.pdf', 'Mi_carnet.pdf'],
    ['carné ñ.pdf', 'carn_.pdf'],
    ['factura #3?.pdf', 'factura_3_.pdf'],
    ['tab\tname.jpg', 'tab_name.jpg'],
    ['trailing.pdf ', 'trailing.pdf'],
    ['  padded name.jpg  ', 'padded_name.jpg'],
    ['a..b.jpg', 'a.b.jpg'],
    ['../../x.jpg', 'x.jpg'],
    ['.hidden.jpg', 'hidden.jpg'],
    ['50%.jpg', '50_.jpg'],
  ])('%j -> %j', (name, safe) => {
    expect(storageSafeFileName(name)).toBe(safe);
  });

  it('never returns an empty name', () => {
    expect(storageSafeFileName('')).toBe('archivo');
    expect(storageSafeFileName('???')).toBe('archivo');
    expect(storageSafeFileName('...')).toBe('archivo');
  });

  it('keeps the end of a long name, where the extension is', () => {
    const safe = storageSafeFileName(`${'x'.repeat(300)}.pdf`);
    expect(safe).toHaveLength(120);
    expect(safe.endsWith('.pdf')).toBe(true);
  });

  it('applies the rules after cutting: no leading dot, never only punctuation', () => {
    const dots = storageSafeFileName(`a${'._'.repeat(100)}b.jpg`);
    expect(dots.length).toBeLessThanOrEqual(120);
    expect(dots).not.toMatch(/^[._]/);
    expect(storageSafeFileName(`a${'-'.repeat(300)}`)).toBe('archivo');
  });
});

describe('uploadFileFromUri', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFunctionsInvoke.mockResolvedValue({ data: { path: 'ok' }, error: null });
  });

  it('preserves the last real FunctionsFetchError and its ENOENT context after both attempts', async () => {
    vi.useFakeTimers();
    try {
      const failures = [new Error('ENOENT: first attempt'), new Error('ENOENT: last attempt')];
      let attempt = 0;
      const transport = vi.fn(async () => { throw failures[attempt++]; });
      const client = createClient('https://upload.test', 'test-key', {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        global: { fetch: transport },
      });
      mockFunctionsInvoke.mockImplementation((name, options) => client.functions.invoke(name, options));
      const result = uploadFileFromUri('driver-documents', 'p', 'file:///missing.jpg', {
        fileName: 'photo.jpg', upsert: true,
      }).catch((err: unknown) => err);
      await vi.advanceTimersByTimeAsync(3_000);
      const error = await result as Error;
      expect(transport).toHaveBeenCalledTimes(2);
      expect(error.cause).toBeInstanceOf(FunctionsFetchError);
      expect((error.cause as FunctionsFetchError).context).toBe(failures[1]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('preserves the original error in the final, non-retryable gateway branch', async () => {
    const original = { name: 'GatewayError', message: 'gateway failed', context: new Error('ENOENT') };
    mockFunctionsInvoke.mockResolvedValue({ data: null, error: original });
    const result = await uploadFileFromUri('driver-documents', 'p', 'file:///missing.jpg', {
      fileName: 'photo.jpg', upsert: true,
    }).catch((err: unknown) => err);
    expect((result as Error).cause).toBe(original);
    expect(mockFunctionsInvoke).toHaveBeenCalledTimes(1);
  });

  it('posts FormData (bucket/path/upsert/contentType) to the storage-upload EF', async () => {
    await uploadFileFromUri('driver-documents', 'path/to/file.jpg', 'file:///tmp/file.jpg', {
      fileName: 'file.jpg',
      mimeType: 'image/jpeg',
      upsert: true,
    });

    expect(mockFunctionsInvoke).toHaveBeenCalledWith('storage-upload', {
      body: expect.any(FormData),
      signal: expect.any(AbortSignal),
    });
    const call = mockFunctionsInvoke.mock.calls[0];
    assert(call);
    const body = call[1].body as FormData;
    expect(body.get('bucket')).toBe('driver-documents');
    expect(body.get('path')).toBe('path/to/file.jpg');
    expect(body.get('upsert')).toBe('true');
    expect(body.get('contentType')).toBe('image/jpeg');
  });

  it('omits contentType when no mimeType is given', async () => {
    // The selfie upload passes no mimeType.
    await uploadFileFromUri('driver-documents', 'selfie-checks/d1/c1/selfie.jpg', 'file:///tmp/selfie.jpg', {
      fileName: 'selfie.jpg',
      upsert: true,
    });

    const call = mockFunctionsInvoke.mock.calls[0];
    assert(call);
    const body = call[1].body as FormData;
    expect(body.get('path')).toBe('selfie-checks/d1/c1/selfie.jpg');
    expect(body.get('contentType')).toBeNull();
  });

  it('sends upsert=false when the caller passes false', async () => {
    await uploadFileFromUri('driver-documents', 'p', 'file:///x.jpg', { fileName: 'x.jpg', upsert: false });

    const call = mockFunctionsInvoke.mock.calls[0];
    assert(call);
    expect((call[1].body as FormData).get('upsert')).toBe('false');
  });

  // Checked by tsc, not at run time: pnpm check-types covers this file.
  it('requires the caller to choose upsert', () => {
    // The path is fixed for the whole call. After a first attempt that did land,
    // a retry without upsert fails with 409 on its own file, so upsert has no
    // default: every caller has to pass it. An optional upsert would be typed
    // boolean | undefined here.
    expectTypeOf<Parameters<typeof uploadFileFromUri>[3]['upsert']>().toEqualTypeOf<boolean>();
  });

  it('falls back to error.message on a gateway error with no JSON body', async () => {
    // A gateway-level failure (no EF response body) → use error.message.
    const uploadErr = { message: 'Network request failed', code: '500' };
    mockFunctionsInvoke.mockResolvedValueOnce({ data: null, error: uploadErr });

    await expect(
      uploadFileFromUri('driver-documents', 'p', 'file:///x.jpg', { fileName: 'x.jpg', upsert: true }),
    ).rejects.toThrow('Network request failed');
  });

  it('surfaces the EF { error, reason } body from a non-2xx (error.context)', async () => {
    // On a 503 the EF returns { error:'db_error', reason:'...' }; supabase-js puts
    // the parsed body on error.context. The thrown Error must carry that reason so
    // a DB/connection blip is diagnosable instead of an opaque non-2xx message.
    const httpErr = {
      message: 'Edge Function returned a non-2xx status code',
      context: {
        json: async () => ({ error: 'db_error', reason: 'statement timeout' }),
      },
    };
    mockFunctionsInvoke.mockResolvedValueOnce({ data: null, error: httpErr });

    await expect(
      uploadFileFromUri('driver-documents', 'p', 'file:///x.jpg', { fileName: 'x.jpg', upsert: true }),
    ).rejects.toThrow('db_error: statement timeout');
  });

  it('uses just the code when the EF body has an error but no reason (forbidden)', async () => {
    // A genuine authorization denial returns a bare { error:'forbidden' } (no
    // reason) — no authz detail is leaked.
    const httpErr = {
      message: 'Edge Function returned a non-2xx status code',
      context: { json: async () => ({ error: 'forbidden' }) },
    };
    mockFunctionsInvoke.mockResolvedValueOnce({ data: null, error: httpErr });

    await expect(
      uploadFileFromUri('driver-documents', 'p', 'file:///x.jpg', { fileName: 'x.jpg', upsert: true }),
    ).rejects.toThrow('forbidden');
  });

  it('throws when the Edge Function body carries an error (2xx with { error })', async () => {
    mockFunctionsInvoke.mockResolvedValueOnce({ data: { error: 'bucket not allowed' }, error: null });

    await expect(
      uploadFileFromUri('driver-documents', 'p', 'file:///x.jpg', { fileName: 'x.jpg', upsert: true }),
    ).rejects.toThrow('bucket not allowed');
  });

  // ── Timeout + retry (Cuban connectivity) ────────────────────────────────────
  // uploadFileFromUri races each invoke against a hard timeout and auto-retries
  // once on a timeout/network-class failure, but never on a real EF denial.

  it('retries once and succeeds after a transient network error', async () => {
    vi.useFakeTimers();
    try {
      // A real supabase-js network failure is a FunctionsFetchError (has `name`).
      const netErr = { name: 'FunctionsFetchError', message: 'Failed to send a request' };
      mockFunctionsInvoke
        .mockResolvedValueOnce({ data: null, error: netErr })
        .mockResolvedValueOnce({ data: { path: 'ok' }, error: null });

      const p = uploadFileFromUri('avatars', 'u/avatar.jpg', 'file:///a.jpg', {
        fileName: 'avatar.jpg',
        upsert: true,
      });
      // Advance past the retry backoff so attempt #2 runs.
      await vi.advanceTimersByTimeAsync(3_000);
      await expect(p).resolves.toBeUndefined();
      expect(mockFunctionsInvoke).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('times out a stalled upload, then retries and succeeds', async () => {
    vi.useFakeTimers();
    try {
      mockFunctionsInvoke
        .mockReturnValueOnce(new Promise(() => {})) // never resolves — a hung request
        .mockResolvedValueOnce({ data: { path: 'ok' }, error: null });

      const p = uploadFileFromUri('avatars', 'u/avatar.jpg', 'file:///a.jpg', {
        fileName: 'avatar.jpg',
        upsert: true,
      });
      // Advance past the per-attempt timeout (45s) + the retry backoff.
      await vi.advanceTimersByTimeAsync(50_000);
      await expect(p).resolves.toBeUndefined();
      expect(mockFunctionsInvoke).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('aborts the request of an attempt that timed out before sending the retry', async () => {
    // Left running, the abandoned upload would share a slow link with the retry.
    vi.useFakeTimers();
    try {
      const signalOf = (call: number) =>
        (mockFunctionsInvoke.mock.calls[call]?.[1] as { signal?: AbortSignal } | undefined)?.signal;
      let firstAbortedWhenRetrySent: boolean | undefined;
      mockFunctionsInvoke
        .mockReturnValueOnce(new Promise(() => {})) // never resolves — a hung request
        .mockImplementationOnce(async () => {
          firstAbortedWhenRetrySent = signalOf(0)?.aborted;
          return { data: { path: 'ok' }, error: null };
        });

      const p = uploadFileFromUri('avatars', 'u/avatar.jpg', 'file:///a.jpg', {
        fileName: 'avatar.jpg',
        upsert: true,
      });
      await vi.advanceTimersByTimeAsync(50_000);
      await expect(p).resolves.toBeUndefined();

      expect(signalOf(0)).toBeInstanceOf(AbortSignal);
      expect(firstAbortedWhenRetrySent).toBe(true);
      expect(signalOf(1)?.aborted).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives up with upload_timeout when both attempts time out, aborting each request', async () => {
    vi.useFakeTimers();
    try {
      // Like functions-js: an aborted request settles as a FunctionsFetchError.
      // This one settles right inside the abort listener, the earliest it can.
      mockFunctionsInvoke.mockImplementation(
        (_name: string, options: { signal: AbortSignal }) =>
          new Promise((resolve) => {
            options.signal.addEventListener('abort', () =>
              resolve({
                data: null,
                error: { name: 'FunctionsFetchError', message: 'Failed to send a request to the Edge Function' },
              }),
            );
          }),
      );

      const p = uploadFileFromUri('avatars', 'u/avatar.jpg', 'file:///a.jpg', {
        fileName: 'avatar.jpg',
        upsert: true,
      });
      // Attach the rejection expectation before advancing (no unhandled rejection).
      const assertion = expect(p).rejects.toThrow('upload_timeout');
      // Two 45 s attempts + the 2 s backoff.
      await vi.advanceTimersByTimeAsync(95_000);
      await assertion;

      expect(mockFunctionsInvoke).toHaveBeenCalledTimes(2);
      for (const [, options] of mockFunctionsInvoke.mock.calls) {
        expect((options as { signal: AbortSignal }).signal.aborted).toBe(true);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives up after the max attempts on a persistent network error', async () => {
    vi.useFakeTimers();
    try {
      mockFunctionsInvoke.mockResolvedValue({
        data: null,
        error: { name: 'FunctionsFetchError', message: 'network down' },
      });

      const p = uploadFileFromUri('avatars', 'u/avatar.jpg', 'file:///a.jpg', {
        fileName: 'avatar.jpg',
        upsert: true,
      });
      // Attach the rejection expectation before advancing so the eventual reject
      // is handled (no unhandled-rejection warning).
      const assertion = expect(p).rejects.toThrow('network down');
      await vi.advanceTimersByTimeAsync(3_000);
      await assertion;
      expect(mockFunctionsInvoke).toHaveBeenCalledTimes(2); // 1 initial + 1 retry
    } finally {
      vi.useRealTimers();
    }
  });

  it('does NOT retry a real EF denial (forbidden)', async () => {
    const httpErr = {
      message: 'Edge Function returned a non-2xx status code',
      context: { json: async () => ({ error: 'forbidden' }) },
    };
    mockFunctionsInvoke.mockResolvedValueOnce({ data: null, error: httpErr });

    await expect(
      uploadFileFromUri('driver-documents', 'p', 'file:///x.jpg', { fileName: 'x.jpg', upsert: true }),
    ).rejects.toThrow('forbidden');
    expect(mockFunctionsInvoke).toHaveBeenCalledTimes(1); // no retry on a denial
  });

  it('turns a 409 document_locked into AppError DOCUMENT_LOCKED, with a Spanish message, and does not retry', async () => {
    // TG-25: storage-upload refuses a driver-docs/ path a driver_documents row already points at.
    const httpErr = {
      message: 'Edge Function returned a non-2xx status code',
      context: {
        json: async () => ({ error: 'document_locked', reason: 'Este archivo ya está registrado y no se puede reemplazar.' }),
      },
    };
    mockFunctionsInvoke.mockResolvedValueOnce({ data: null, error: httpErr });

    const err = await uploadFileFromUri('driver-documents', 'driver-docs/d1/drivers_license/1-a.jpg', 'file:///a.jpg', {
      fileName: 'a.jpg',
      upsert: true,
    }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe('DOCUMENT_LOCKED');
    expect((err as AppError).statusCode).toBe(409);
    expect((err as AppError).message).toMatch(/no se puede reemplazar/);
    expect((err as AppError).message).not.toMatch(/document_locked/);
    // getErrorMessage is what the driver app's alerts print.
    expect(getErrorMessage(err)).toBe((err as AppError).message);
    expect(mockFunctionsInvoke).toHaveBeenCalledTimes(1);
  });
});
