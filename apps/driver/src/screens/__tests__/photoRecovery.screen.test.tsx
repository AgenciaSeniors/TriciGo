import { act } from 'react';
import { Text } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { driverService } from '@tricigo/api';
import { renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { usePhotoSlots, type PhotoSlot } from '@/components/vehicle/usePhotoSlots';
import { consumeRecoveredPickerAsset, restoreRecoveredPickerAsset } from '@/lib/cameraRecovery';

const mocks = vi.hoisted(() => ({
  manipulateAsync: vi.fn(),
  fs: {
    documentDirectory: 'file:///app/documents/', cacheDirectory: 'file:///app/cache/',
    getInfoAsync: vi.fn(), makeDirectoryAsync: vi.fn(), moveAsync: vi.fn(),
    copyAsync: vi.fn(), readDirectoryAsync: vi.fn(), deleteAsync: vi.fn(),
  },
}));
vi.mock('expo-file-system/legacy', () => mocks.fs);
vi.mock('expo-image-manipulator', () => ({ manipulateAsync: mocks.manipulateAsync, SaveFormat: { JPEG: 'jpeg' } }));

const flow = 'photo-recovery-regression';
const empty: PhotoSlot[] = [{ uri: null, documentId: null, uploading: false, uploaded: false, error: null }];
let slots: ReturnType<typeof usePhotoSlots<PhotoSlot>>;
function Form() {
  slots = usePhotoSlots(flow, empty, 'vehicle-test');
  return <Text>{slots.photos[0]?.uri ?? ''}</Text>;
}

// Real disk operations, especially rename (the source disappears), behind Expo's interface.
describe('vehicle photo recovery during compression', () => {
  let root: string;
  const path = (uri: string) => join(root, uri.replace('file:///app/', ''));
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'photo-recovery-'));
    mocks.fs.makeDirectoryAsync.mockImplementation(async (uri: string) => { mkdirSync(path(uri), { recursive: true }); });
    mocks.fs.getInfoAsync.mockImplementation(async (uri: string) => {
      if (!existsSync(path(uri))) return { exists: false, uri };
      const info = statSync(path(uri));
      return { exists: true, uri, size: info.size, isDirectory: info.isDirectory(), modificationTime: info.mtimeMs / 1000 };
    });
    mocks.fs.moveAsync.mockImplementation(async ({ from, to }: { from: string; to: string }) => { renameSync(path(from), path(to)); });
    mocks.fs.copyAsync.mockImplementation(async ({ from, to }: { from: string; to: string }) => { copyFileSync(path(from), path(to)); });
    mocks.fs.readDirectoryAsync.mockImplementation(async (uri: string) => existsSync(path(uri)) ? readdirSync(path(uri)) : []);
    mocks.fs.deleteAsync.mockImplementation(async (uri: string) => { rmSync(path(uri), { force: true }); });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(root, { recursive: true, force: true });
  });

  it('restores a readable picker source after closing the form, then uploads after reopening', async () => {
    const original = 'file:///app/cache/picker.jpg';
    const derived = 'file:///app/cache/large.jpg';
    mkdirSync(path('file:///app/cache/'), { recursive: true });
    writeFileSync(path(original), Buffer.alloc(1000, 7));
    writeFileSync(path(derived), Buffer.alloc(2000, 8));
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    mocks.manipulateAsync.mockImplementationOnce(async () => {
      await held;
      return { uri: derived };
    }).mockResolvedValue({ uri: derived });
    restoreRecoveredPickerAsset(flow, {
      asset: { uri: original, mimeType: 'image/jpeg', width: 100, height: 100 },
      meta: { index: '0', target: 'vehicle-test' },
    });
    const first = await renderScreen(Form);
    await waitFor(() => expect(mocks.manipulateAsync).toHaveBeenCalledTimes(1));
    await first.unmount();
    await act(async () => { release(); });
    // The first compression finished after unmounting; its move/copy really ran.
    await waitFor(() => expect(mocks.fs.copyAsync.mock.calls.length + mocks.fs.moveAsync.mock.calls.length).toBe(1));
    const firstOutput = (mocks.fs.copyAsync.mock.calls[0] ?? mocks.fs.moveAsync.mock.calls[0])![0].to as string;
    expect(existsSync(path(firstOutput))).toBe(true);
    const recovered = await consumeRecoveredPickerAsset(flow);
    expect(recovered?.asset.uri).toBe(original);
    expect(existsSync(path(recovered!.asset.uri))).toBe(true);
    restoreRecoveredPickerAsset(flow, recovered!);

    const backend = installFakeSupabase();
    backend.onFunction('storage-upload', () => json({ ok: true }));
    backend.onPath('/rest/v1/driver_documents', (req) => restRowsResponse(req, [{ id: 'document-test' }]));
    await renderScreen(Form);
    await waitFor(() => expect(slots.photos[0]?.uri?.startsWith('file:///app/documents/pending-uploads/')).toBe(true));
    let result: unknown;
    await act(async () => {
      result = await slots.uploadMissing(async (slot) => {
        // Model the native transport's file read before running the real API service.
        expect(readFileSync(path(slot.uri!))).toEqual(Buffer.alloc(1000, 7));
        return driverService.uploadDocument('driver-test', 'vehicle_photo', slot.uri!, 'photo.jpg');
      });
    });
    expect(result).toBeNull();
    expect(slots.photos[0]?.uploaded).toBe(true);
    expect(backend.calls('storage-upload')).toHaveLength(1);
  });
});
