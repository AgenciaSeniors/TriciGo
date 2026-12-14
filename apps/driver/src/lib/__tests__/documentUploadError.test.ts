import { beforeAll, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { AppError, setSupabaseClient, uploadFileFromUri } from '@tricigo/api';
import { getErrorMessage } from '@tricigo/utils';
import { bootI18n } from '../i18nStartup';
import { documentUploadErrorMessage } from '../documentUploadError';
import { vehicleErrorText } from '../vehicleLabel';

// TG-25 (cross-review R2): storage-upload refuses a driver document a row already points at with
// 409 document_locked. The real upload helper turns it into AppError DOCUMENT_LOCKED with a Spanish
// message; the documents screens have to show it in the app's language.
const invoke = vi.fn();

beforeAll(() => {
  bootI18n();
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

  it('leaves any other failure to getErrorMessage', () => {
    const tc = i18n.getFixedT('en', 'common');
    const other = new Error('db_error: connection failure');
    expect(documentUploadErrorMessage(other, tc)).toBe(getErrorMessage(other));
    expect(vehicleErrorText(other, tc)).toBe(getErrorMessage(other));
    const forbidden = new AppError('forbidden', 'FORBIDDEN', 403);
    expect(documentUploadErrorMessage(forbidden, tc)).toBe(getErrorMessage(forbidden));
  });
});
