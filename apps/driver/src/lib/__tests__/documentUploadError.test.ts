import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient, FunctionsFetchError } from '@supabase/supabase-js';
import { i18n } from '@tricigo/i18n';
import { AppError, driverService, setSupabaseClient, uploadFileFromUri } from '@tricigo/api';
import { bootI18n } from '../i18nStartup';
import { documentUploadErrorMessage } from '../documentUploadError';
import { vehicleErrorText } from '../vehicleLabel';

// TG-25 (cross-review R2): storage-upload refuses a driver document a row already points at with
// 409 document_locked. The real upload helper turns it into AppError DOCUMENT_LOCKED with a Spanish
// message; the documents screens have to show it in the app's language.
const invoke = vi.fn();

beforeAll(() => {
  bootI18n();
});
beforeEach(() => {
  // Only what setSupabaseClient and the upload helper touch.
  const client = {
    functions: { invoke },
    auth: {
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      getSession: async () => ({ data: { session: null }, error: null }),
    },
    realtime: { setAuth() {} },
  };
  setSupabaseClient(client as unknown as Parameters<typeof setSupabaseClient>[0]);
});

async function refusedUpload(): Promise<unknown> {
  invoke.mockReset();
  invoke.mockResolvedValueOnce({
    data: null,
    error: {
      message: 'Edge Function returned a non-2xx status code',
      context: { json: async () => ({ error: 'document_locked', reason: 'Este archivo ya está registrado.' }) },
    },
  });
  return uploadFileFromUri('driver-documents', 'driver-docs/d1/drivers_license/1760000000000-a.jpg', 'file:///a.jpg', {
    fileName: 'a.jpg',
    upsert: true,
  }).catch((e: unknown) => e);
}

describe('documentUploadErrorMessage', () => {
  it('shows the missing-file key after a real document upload exhausts its transport retries', async () => {
    vi.useFakeTimers();
    try {
      const failures = [new Error('ENOENT: first open failed'), new Error('ENOENT: final open failed')];
      let attempts = 0;
      const transport = vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes('/functions/v1/storage-upload')) throw failures[attempts++];
        // uploadDocument checks its stable id after a failure; no row was saved.
        return new Response('[]', { headers: { 'Content-Type': 'application/json' } });
      });
      const client = createClient('https://upload.test', 'test-key', {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        global: { fetch: transport },
      });
      setSupabaseClient(client);
      const error = driverService.uploadDocument(
        'driver-test', 'vehicle_photo', 'file:///missing.jpg', 'photo.jpg', 'image/jpeg',
        'vehicle-test', '00000000-0000-4000-8000-000000000162',
      ).catch((err: unknown) => err);
      await vi.advanceTimersByTimeAsync(3_000);
      const err = await error;
      expect(attempts).toBe(2);
      expect((err as Error).cause).toBeInstanceOf(FunctionsFetchError);
      expect(((err as Error).cause as FunctionsFetchError).context).toBe(failures[1]);
      const t = vi.fn((key: string) => key);
      expect(documentUploadErrorMessage(err, t)).toBe('driver:errors.upload_file_missing');
      expect(vehicleErrorText(err, t)).toBe('errors.upload_file_missing');
      expect(t).toHaveBeenLastCalledWith('errors.upload_file_missing', { ns: 'driver' });
      for (const [lng, text] of [
        ['es', 'Vuelve a elegir la foto.'],
        ['en', 'Choose the photo again.'],
        ['pt', 'Escolha a foto de novo.'],
      ] as const) {
        expect(i18n.getResource(lng, 'driver', 'errors.upload_file_missing')).toBe(text);
        expect(documentUploadErrorMessage(err, i18n.getFixedT(lng, 'common'))).toBe(text);
        expect(vehicleErrorText(err, i18n.getFixedT(lng, 'driver'))).toBe(text);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    new Error('ENOENT: open failed'),
    new Error('java.io.FileNotFoundException: photo.jpg'),
    'open failed: No such file or directory',
    { code: 'ENOENT' },
    { message: 'Failed to send a request to the Edge Function', context: new Error('ENOENT') },
  ])('asks to pick the photo again for a missing local file: %o', (err) => {
    expect(documentUploadErrorMessage(err, i18n.getFixedT('es', 'common'))).toBe('Vuelve a elegir la foto.');
    expect(vehicleErrorText(err, i18n.getFixedT('es', 'driver'))).toBe('Vuelve a elegir la foto.');
  });

  it.each([
    ['en', 'Choose the photo again.'],
    ['pt', 'Escolha a foto de novo.'],
  ])('translates the missing-file action in %s', (lng, text) => {
    expect(documentUploadErrorMessage(new Error('ENOENT'), i18n.getFixedT(lng, 'common'))).toBe(text);
  });

  it.each([
    ['en', "This file is already registered and can't be replaced. Upload the document again."],
    ['es', 'Este archivo ya está registrado y no se puede reemplazar. Vuelve a subir el documento.'],
    ['pt', 'Este arquivo já está registrado e não pode ser substituído. Envie o documento de novo.'],
  ])('shows a refused document in %s, after one call and no retry', async (lng, text) => {
    const err = await refusedUpload();
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe('DOCUMENT_LOCKED');
    expect((err as AppError).statusCode).toBe(409);
    expect(documentUploadErrorMessage(err, i18n.getFixedT(lng, 'common'))).toBe(text);
  });

  it("keeps the error's own Spanish text when the key is missing", async () => {
    const err = await refusedUpload();
    const missing = (_key: string, opts?: Record<string, unknown>) => String(opts?.defaultValue);
    expect(documentUploadErrorMessage(err, missing)).toBe((err as AppError).message);
  });

  // TG-390: the upload worked and the row did not, or the save never reached the database. The
  // driver read PostgREST's own words, and our Spanish whatever the app's language.
  it.each([
    ['es', { code: 'PGRST002', message: 'Could not query the database for the schema cache. Retrying.' }, 'Error del servidor. Inténtalo más tarde.'],
    ['en', { code: 'PGRST002', message: 'Could not query the database for the schema cache. Retrying.' }, 'Server error. Try again later.'],
    ['pt', { code: 'PGRST002', message: 'Could not query the database for the schema cache. Retrying.' }, 'Erro do servidor. Tente mais tarde.'],
    ['es', { code: '', message: 'TypeError: Network request failed' }, 'Error de conexión. Verifica tu red.'],
    ['en', { code: '', message: 'TypeError: Network request failed' }, 'Connection error. Check your network.'],
    ['pt', { code: '', message: 'TypeError: Network request failed' }, 'Erro de conexão. Verifique sua rede.'],
    ['en', new AppError('forbidden', 'FORBIDDEN', 403), 'Session expired. Please sign in again.'],
  ] as const)('%s, %o: our own text', (lng, err, text) => {
    expect(documentUploadErrorMessage(err, i18n.getFixedT(lng, 'common'))).toBe(text);
    expect(vehicleErrorText(err, i18n.getFixedT(lng, 'driver'))).toBe(text);
  });

  it('keeps the reason our server gives for a refusal', () => {
    const refusal = { code: 'P0001', message: 'Desconéctate antes de cambiar el tipo o la chapa del vehículo.' };
    expect(documentUploadErrorMessage(refusal, i18n.getFixedT('es', 'common'))).toBe(refusal.message);
    expect(vehicleErrorText(refusal, i18n.getFixedT('es', 'driver'))).toBe(refusal.message);
  });
});

// TG-357, review R1: storage-upload answers 413 file_too_large and 415 unsupported_media_type,
// and sending the same file again cannot fix either. Every documents screen (and the vehicle
// ones) says how to fix the file; only a failure of the connection asks to check it.
describe('an upload storage-upload refused, through the real upload helper', () => {
  async function failedUpload(status: number, body: unknown): Promise<unknown> {
    invoke.mockReset();
    invoke.mockResolvedValue({
      data: null,
      error: {
        name: 'FunctionsHttpError',
        message: 'Edge Function returned a non-2xx status code',
        context: {
          status,
          json: async () => { if (body === undefined) throw new SyntaxError('no JSON'); return body; },
        },
      },
    });
    return uploadFileFromUri('driver-documents', 'driver-docs/d1/national_id/1760000000000-a.pdf', 'file:///a.pdf', {
      fileName: 'a.pdf',
      upsert: false,
    }).catch((e: unknown) => e);
  }

  it.each([
    ['es', 413, { error: 'file_too_large' }, 'El archivo pesa más de 15 MB. Elige uno más liviano o toma una foto nueva.'],
    ['en', 413, { error: 'file_too_large' }, 'The file is larger than 15 MB. Choose a smaller one or take a new photo.'],
    ['pt', 413, { error: 'file_too_large' }, 'O arquivo tem mais de 15 MB. Escolha um menor ou tire uma foto nova.'],
    ['es', 413, undefined, 'El archivo pesa más de 15 MB. Elige uno más liviano o toma una foto nueva.'],
    ['es', 415, { error: 'unsupported_media_type' }, 'No podemos subir ese tipo de archivo. Elige una foto (JPG, PNG, WEBP o HEIC) o un PDF.'],
    ['en', 415, { error: 'unsupported_media_type' }, "We can't upload that type of file. Choose a photo (JPG, PNG, WEBP or HEIC) or a PDF."],
    ['pt', 415, { error: 'unsupported_media_type' }, 'Não conseguimos enviar esse tipo de arquivo. Escolha uma foto (JPG, PNG, WEBP ou HEIC) ou um PDF.'],
    ['es', 502, undefined, 'No pudimos subir el archivo. Revisa tu conexión e inténtalo de nuevo.'],
    ['en', 500, { error: 'unknown_error' }, "We couldn't upload the file. Check your connection and try again."],
    ['pt', 403, { error: 'forbidden' }, 'Não conseguimos enviar o arquivo. Escolha-o de novo e, se continuar falhando, escreva para o Suporte.'],
  ] as const)('%s, HTTP %i %o', async (lng, status, body, text) => {
    const err = await failedUpload(status, body);
    expect(documentUploadErrorMessage(err, i18n.getFixedT(lng, 'common'))).toBe(text);
    expect(vehicleErrorText(err, i18n.getFixedT(lng, 'driver'))).toBe(text);
  });
});
