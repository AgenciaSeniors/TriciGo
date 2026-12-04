import { describe, expect, it, vi } from 'vitest';
import {
  checkDriverDocReplace,
  DOCUMENT_LOCKED_REASON,
  driverDocTakenVerdict,
  isDriverDocKey,
  isStorageDuplicate,
  type DriverDocLookups,
} from './driver-docs';

const DP = '00000000-0000-4000-8000-000000000301';
const PATH = `driver-docs/${DP}/drivers_license/1760000000000-licencia.jpg`;
const SEGS = PATH.split('/');

// storage-upload answers these from the database with the service-role client.
function lookups(opts: { rowAtPath?: boolean; isAdmin?: boolean }) {
  return {
    documentAt: vi.fn(async (_path: string) => opts.rowAtPath ?? false),
    isAdmin: vi.fn(async () => opts.isAdmin ?? false),
  } satisfies DriverDocLookups;
}

describe('checkDriverDocReplace', () => {
  it('refuses a path a driver_documents row already points at', async () => {
    const l = lookups({ rowAtPath: true });
    expect(await checkDriverDocReplace('driver-documents', SEGS, PATH, l)).toBe('document_locked');
    expect(l.documentAt).toHaveBeenCalledWith(PATH);
  });

  it('lets a new path through without asking for the role', async () => {
    const l = lookups({ rowAtPath: false });
    expect(await checkDriverDocReplace('driver-documents', SEGS, PATH, l)).toBe('allowed');
    expect(l.isAdmin).not.toHaveBeenCalled();
  });

  it('lets a platform admin rewrite a path that has a row', async () => {
    const l = lookups({ rowAtPath: true, isAdmin: true });
    expect(await checkDriverDocReplace('driver-documents', SEGS, PATH, l)).toBe('allowed');
  });

  it.each([
    ['selfie-checks', ['selfie-checks', DP, '0c1d2e3f-0000-4000-8000-000000000001', 'selfie.jpg']],
    ['fleet-docs', ['fleet-docs', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-000000000201', 'a.jpg']],
  ])('does not look anything up under %s/', async (_prefix, segs) => {
    const l = lookups({ rowAtPath: true });
    expect(await checkDriverDocReplace('driver-documents', segs, segs.join('/'), l)).toBe('allowed');
    expect(l.documentAt).not.toHaveBeenCalled();
  });

  it('does not look anything up in another bucket', async () => {
    const l = lookups({ rowAtPath: true });
    expect(await checkDriverDocReplace('avatars', [DP, 'avatar.jpg'], `${DP}/avatar.jpg`, l)).toBe('allowed');
    expect(l.documentAt).not.toHaveBeenCalled();
  });

  it('fails closed when the lookup fails', async () => {
    const l = lookups({});
    l.documentAt.mockRejectedValueOnce(new Error('connection failure'));
    await expect(checkDriverDocReplace('driver-documents', SEGS, PATH, l)).rejects.toThrow('connection failure');
  });

  it('explains the refusal in Spanish, for the installed apps that print it as is', () => {
    expect(DOCUMENT_LOCKED_REASON).toMatch(/no se puede reemplazar/);
    expect(DOCUMENT_LOCKED_REASON).toMatch(/Actualiza la app/);
  });
});

describe('isDriverDocKey', () => {
  it('is true only for driver-docs/ in driver-documents', () => {
    expect(isDriverDocKey('driver-documents', SEGS)).toBe(true);
    expect(isDriverDocKey('driver-documents', ['selfie-checks', DP, 'x', 'selfie.jpg'])).toBe(false);
    expect(isDriverDocKey('driver-documents', ['fleet-docs', 'c', 'm', 'l.jpg'])).toBe(false);
    expect(isDriverDocKey('avatars', SEGS)).toBe(false);
  });
});

describe('isStorageDuplicate', () => {
  it('recognises every way Storage has said that a key is taken', () => {
    expect(isStorageDuplicate({ message: 'The resource already exists', status: 409, statusCode: '409' })).toBe(true);
    expect(isStorageDuplicate({ message: 'The resource already exists', status: 400, statusCode: '409' })).toBe(true);
    expect(isStorageDuplicate({ message: 'Duplicate', status: 409 })).toBe(true);
    expect(isStorageDuplicate({ message: 'The resource already exists' })).toBe(true);
  });

  it('is false for any other failure', () => {
    expect(isStorageDuplicate({ message: 'Payload too large', status: 413, statusCode: '413' })).toBe(false);
    expect(isStorageDuplicate({ message: 'new row violates row-level security policy', status: 403, statusCode: '403' })).toBe(false);
    expect(isStorageDuplicate(null)).toBe(false);
    expect(isStorageDuplicate('409')).toBe(false);
  });
});

describe('driverDocTakenVerdict', () => {
  it('is document_locked when a row points at the taken key, existing when none does', async () => {
    expect(await driverDocTakenVerdict(PATH, lookups({ rowAtPath: true }))).toBe('document_locked');
    expect(await driverDocTakenVerdict(PATH, lookups({ rowAtPath: false }))).toBe('existing');
  });

  it('fails closed when the lookup fails', async () => {
    const l = lookups({});
    l.documentAt.mockRejectedValueOnce(new Error('connection failure'));
    await expect(driverDocTakenVerdict(PATH, l)).rejects.toThrow('connection failure');
  });
});
