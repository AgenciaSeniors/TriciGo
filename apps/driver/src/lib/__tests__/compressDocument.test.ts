import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compressDocument } from '../compressDocument';

const mocks = vi.hoisted(() => ({
  platform: { OS: 'android' },
  manipulateAsync: vi.fn(),
  fs: {
    documentDirectory: 'file:///app/documents/',
    cacheDirectory: 'file:///app/cache/',
    getInfoAsync: vi.fn(),
    makeDirectoryAsync: vi.fn(),
    moveAsync: vi.fn(),
    copyAsync: vi.fn(),
    readDirectoryAsync: vi.fn(),
    deleteAsync: vi.fn(),
  },
}));
vi.mock('react-native', () => ({ Platform: mocks.platform }));
vi.mock('expo-image-manipulator', () => ({
  manipulateAsync: mocks.manipulateAsync,
  SaveFormat: { JPEG: 'jpeg' },
}));
// Both imports are mocked so the regression also runs against origin/master.
vi.mock('expo-file-system', () => mocks.fs);
vi.mock('expo-file-system/legacy', () => mocks.fs);

const cachePhoto = 'file:///app/cache/ImageManipulator/compressed.jpg';
const pending = 'file:///app/documents/pending-uploads/';
const now = Date.parse('2026-12-14T12:00:00Z');
const cutoff = now / 1000 - 24 * 60 * 60;

beforeEach(() => {
  vi.resetAllMocks();
  mocks.platform.OS = 'android';
  vi.spyOn(Date, 'now').mockReturnValue(now);
  mocks.manipulateAsync.mockResolvedValue({ uri: cachePhoto });
  mocks.fs.readDirectoryAsync.mockResolvedValue([]);
  mocks.fs.getInfoAsync.mockImplementation(async (uri: string) => ({
    exists: true, uri, isDirectory: false, modificationTime: now / 1000,
    size: uri === cachePhoto ? 200 : 1000,
  }));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('compressDocument pending uploads', () => {
  it.each(['android', 'ios'])('keeps the compressed upload in documents on %s', async (os) => {
    mocks.platform.OS = os;
    const result = await compressDocument('file:///gallery/photo.jpg');
    expect(result).toMatchObject({ originalBytes: 1000, compressedBytes: 200, wasCompressed: true });
    expect(result.uri).toMatch(/^file:\/\/\/app\/documents\/pending-uploads\/.+\.jpg$/);
    expect(mocks.fs.makeDirectoryAsync).toHaveBeenCalledWith(pending, { intermediates: true });
    expect(mocks.fs.moveAsync).toHaveBeenCalledWith({ from: cachePhoto, to: result.uri });
  });

  it('falls back to the compressed cache URI if moving fails', async () => {
    mocks.fs.moveAsync.mockRejectedValue(new Error('disk full'));
    expect(await compressDocument('file:///gallery/photo.jpg')).toMatchObject({ uri: cachePhoto, wasCompressed: true });
  });

  it('falls back to cache if creating the directory fails', async () => {
    mocks.fs.makeDirectoryAsync.mockRejectedValue(new Error('disk full'));
    expect(await compressDocument('file:///gallery/photo.jpg')).toMatchObject({ uri: cachePhoto, wasCompressed: true });
  });

  it('does not change web upload URIs or use native file operations', async () => {
    mocks.platform.OS = 'web';
    vi.stubGlobal('fetch', vi.fn(async (uri: string) => ({ blob: async () => ({ size: uri === cachePhoto ? 200 : 1000 }) })));
    expect(await compressDocument('blob:gallery')).toMatchObject({ uri: cachePhoto, wasCompressed: true });
    expect(mocks.fs.getInfoAsync).not.toHaveBeenCalled();
    expect(mocks.fs.moveAsync).not.toHaveBeenCalled();
    expect(mocks.fs.readDirectoryAsync).not.toHaveBeenCalled();
  });

  it('retains a cache image when compression fails', async () => {
    mocks.manipulateAsync.mockRejectedValue(new Error('cannot manipulate'));
    const result = await compressDocument('file:///app/cache/picker/original.png');
    expect(result.wasCompressed).toBe(false);
    expect(result.uri).toMatch(/^file:\/\/\/app\/documents\/pending-uploads\/.+\.png$/);
    expect(mocks.fs.copyAsync).toHaveBeenCalledWith({ from: 'file:///app/cache/picker/original.png', to: result.uri });
  });

  it.each(['file:///gallery/original.png', 'content://media/photo', 'file:///app/cache-other/photo.jpg'])(
    'does not move an uncompressed image outside the app cache: %s', async (uri) => {
      mocks.manipulateAsync.mockRejectedValue(new Error('cannot manipulate'));
      expect(await compressDocument(uri)).toMatchObject({ uri, wasCompressed: false });
      expect(mocks.fs.moveAsync).not.toHaveBeenCalled();
    },
  );

  it('retains the cached original when compression would enlarge it', async () => {
    mocks.fs.getInfoAsync.mockImplementation(async (uri: string) => ({
      exists: true, uri, size: uri === cachePhoto ? 2000 : 1000,
    }));
    const result = await compressDocument('file:///app/cache/original.jpg');
    expect(result).toMatchObject({ wasCompressed: false, compressedBytes: 1000 });
    expect(result.uri.startsWith(pending)).toBe(true);
    expect(mocks.fs.copyAsync).toHaveBeenCalledWith({ from: 'file:///app/cache/original.jpg', to: result.uri });
  });

  it('uses distinct file names for concurrent uploads', async () => {
    const results = await Promise.all([compressDocument('file:///gallery/a.jpg'), compressDocument('file:///gallery/b.jpg')]);
    expect(results.every((r) => r.uri.startsWith(pending))).toBe(true);
    expect(results[0]!.uri).not.toBe(results[1]!.uri);
  });

  it('deletes only files older than 24 hours, not recent files, directories or missing entries', async () => {
    mocks.fs.readDirectoryAsync.mockResolvedValue(['old.jpg', 'recent.jpg', 'boundary.jpg', 'folder', 'gone.jpg', 'unknown.jpg']);
    mocks.fs.getInfoAsync.mockImplementation(async (uri: string) => ({
      exists: !uri.endsWith('gone.jpg'), uri, size: uri === cachePhoto ? 200 : 1000,
      isDirectory: uri.endsWith('folder'),
      modificationTime: uri.endsWith('recent.jpg') ? cutoff + 1
        : uri.endsWith('boundary.jpg') ? cutoff
        : uri.endsWith('unknown.jpg') ? undefined : cutoff - 1,
    }));
    const result = await compressDocument('file:///gallery/photo.jpg');
    expect(result.uri.startsWith(pending)).toBe(true);
    await vi.waitFor(() => expect(mocks.fs.deleteAsync).toHaveBeenCalledTimes(1));
    expect(mocks.fs.deleteAsync).toHaveBeenCalledWith(`${pending}old.jpg`, { idempotent: true });
  });

  it('returns while cleanup is still pending', async () => {
    let release!: (names: string[]) => void;
    mocks.fs.readDirectoryAsync.mockReturnValue(new Promise<string[]>((resolve) => { release = resolve; }));
    try {
      expect((await compressDocument('file:///gallery/photo.jpg')).uri.startsWith(pending)).toBe(true);
      expect(mocks.fs.readDirectoryAsync).toHaveBeenCalledWith(pending);
    } finally {
      release?.([]);
    }
  });

  it('continues cleanup after one deletion fails, without rejecting the upload', async () => {
    mocks.fs.readDirectoryAsync.mockResolvedValue(['old.jpg', 'other.jpg']);
    mocks.fs.getInfoAsync.mockImplementation(async (uri: string) => ({
      exists: true, uri, size: uri === cachePhoto ? 200 : 1000, isDirectory: false, modificationTime: cutoff - 1,
    }));
    mocks.fs.deleteAsync.mockRejectedValueOnce(new Error('cannot delete'));
    expect((await compressDocument('file:///gallery/photo.jpg')).uri.startsWith(pending)).toBe(true);
    await vi.waitFor(() => expect(mocks.fs.deleteAsync).toHaveBeenCalledWith(`${pending}other.jpg`, { idempotent: true }));
  });

  it('ignores a failed cleanup listing', async () => {
    mocks.fs.readDirectoryAsync.mockRejectedValue(new Error('cannot list'));
    expect((await compressDocument('file:///gallery/photo.jpg')).uri.startsWith(pending)).toBe(true);
  });
});

describe('PDF retention', () => {
  it('does not move a PDF from the gallery', async () => {
    expect(await compressDocument('file:///gallery/license.pdf', 'application/pdf')).toMatchObject({
      uri: 'file:///gallery/license.pdf', wasCompressed: false,
    });
    expect(mocks.manipulateAsync).not.toHaveBeenCalled();
    expect(mocks.fs.moveAsync).not.toHaveBeenCalled();
  });

  it('retains a PDF from the app cache in documents without compression', async () => {
    const result = await compressDocument('file:///app/cache/picker/license.pdf', 'application/pdf');
    expect(result).toMatchObject({ originalBytes: 1000, compressedBytes: 1000, wasCompressed: false });
    expect(result.uri).toMatch(/^file:\/\/\/app\/documents\/pending-uploads\/.+\.pdf$/);
    expect(mocks.fs.copyAsync).toHaveBeenCalledWith({ from: 'file:///app/cache/picker/license.pdf', to: result.uri });
    expect(mocks.manipulateAsync).not.toHaveBeenCalled();
  });
});

// Exercise the filesystem boundary with real files: rename removes its source,
// copy keeps it, and cleanup unlinks files that subsequent reads must still use.
describe('pending upload file lifecycle', () => {
  let root: string;
  let output = 0;
  const path = (uri: string) => join(root, uri.replace('file:///app/', ''));
  const put = (uri: string, bytes: number) => {
    mkdirSync(join(path(uri), '..'), { recursive: true });
    writeFileSync(path(uri), Buffer.alloc(bytes, 7));
    const seconds = Date.now() / 1000;
    utimesSync(path(uri), seconds, seconds);
    return uri;
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'pending-upload-'));
    output = 0;
    mocks.fs.makeDirectoryAsync.mockImplementation(async (uri: string) => { mkdirSync(path(uri), { recursive: true }); });
    mocks.fs.getInfoAsync.mockImplementation(async (uri: string) => {
      if (!existsSync(path(uri))) return { exists: false, uri };
      const info = statSync(path(uri));
      return { exists: true, uri, size: info.size, isDirectory: info.isDirectory(), modificationTime: info.mtimeMs / 1000 };
    });
    mocks.fs.moveAsync.mockImplementation(async ({ from, to }: { from: string; to: string }) => { renameSync(path(from), path(to)); });
    mocks.fs.copyAsync.mockImplementation(async ({ from, to }: { from: string; to: string }) => { copyFileSync(path(from), path(to)); });
    mocks.fs.deleteAsync.mockImplementation(async (uri: string) => { rmSync(path(uri), { force: true }); });
    mocks.fs.readDirectoryAsync.mockImplementation(async (uri: string) => existsSync(path(uri)) ? readdirSync(path(uri)) : []);
    mocks.manipulateAsync.mockImplementation(async () => ({ uri: put(`file:///app/cache/derived-${output++}.jpg`, 200) }));
  });
  afterEach(() => { rmSync(root, { recursive: true, force: true }); });

  it.each([false, true])('keeps two selected photos after 25 hours and a third pick (concurrent: %s)', async (concurrent) => {
    const a = put('file:///app/cache/a.jpg', 1000);
    const b = put('file:///app/cache/b.jpg', 1000);
    const selected = concurrent
      ? await Promise.all([compressDocument(a), compressDocument(b)])
      : [await compressDocument(a), await compressDocument(b)];
    // An abandoned file from an earlier process must still be collected.
    const abandoned = put(`${pending}abandoned.jpg`, 100);
    vi.mocked(Date.now).mockReturnValue(now + 25 * 60 * 60 * 1000);
    await compressDocument(put('file:///app/cache/c.jpg', 1000));
    await vi.waitFor(() => expect(existsSync(path(abandoned))).toBe(false));
    for (const photo of selected) {
      expect(existsSync(path(photo.uri))).toBe(true);
      expect(readFileSync(path(photo.uri))).toEqual(Buffer.alloc(200, 7));
    }
    expect(existsSync(path('file:///app/cache/derived-0.jpg'))).toBe(false);
  });

  it.each(['larger', 'failed'])('keeps the picker source readable for recovery when compression is %s', async (outcome) => {
    const original = put('file:///app/cache/picker.jpg', 1000);
    if (outcome === 'failed') mocks.manipulateAsync.mockRejectedValue(new Error('cannot manipulate'));
    else mocks.manipulateAsync.mockImplementation(async () => ({ uri: put(`file:///app/cache/large-${output++}.jpg`, 2000) }));
    const first = await compressDocument(original);
    expect(readFileSync(path(first.uri))).toEqual(Buffer.alloc(1000, 7));
    expect(existsSync(path(original))).toBe(true);
    const retry = await compressDocument(original);
    expect(readFileSync(path(retry.uri))).toEqual(Buffer.alloc(1000, 7));
  });
});
