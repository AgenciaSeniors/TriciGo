// cameraRecovery: the marker around a picker launch, and the telemetry a surviving marker
// sends on the next launch (Sentry TRICIGO-MOBILE-1B, TRICIGO-MOBILE-14).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const storage = vi.hoisted(() => new Map<string, string>());
const picker = vi.hoisted(() => ({ pending: null as unknown, failure: null as unknown }));
const sentry = vi.hoisted(() => ({ captureMessage: vi.fn() }));

vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (k: string) => (storage.has(k) ? storage.get(k)! : null),
    setItem: async (k: string, v: string) => void storage.set(k, v),
    removeItem: async (k: string) => void storage.delete(k),
  },
}));
vi.mock('expo-image-picker', () => ({
  getPendingResultAsync: async () => {
    if (picker.failure) throw picker.failure;
    return picker.pending;
  },
}));
vi.mock('../sentry', () => ({ Sentry: sentry }));

const MARKER_KEY = '@tricigo/pending-picker-flow';

// The module keeps a one-shot capture per process: each test gets a fresh copy.
async function load() {
  vi.resetModules();
  return import('../cameraRecovery');
}

beforeEach(() => {
  storage.clear();
  picker.pending = null;
  picker.failure = null;
  sentry.captureMessage.mockClear();
});

describe('launchPickerWithRecovery', () => {
  it('marks the flow while the picker is open and clears it when it returns', async () => {
    const { launchPickerWithRecovery } = await load();
    let during: string | null = null;
    const result = await launchPickerWithRecovery('onboarding-doc', { docType: 'selfie' }, async () => {
      during = storage.get(MARKER_KEY) ?? null;
      return { canceled: true, assets: null };
    });
    expect(result).toEqual({ canceled: true, assets: null });
    expect(JSON.parse(during ?? 'null')).toMatchObject({ flow: 'onboarding-doc', meta: { docType: 'selfie' } });
    expect(storage.has(MARKER_KEY)).toBe(false);
  });

  it('clears the marker when the picker throws, and the error reaches the caller', async () => {
    const { launchPickerWithRecovery } = await load();
    const failure = new Error('Failed to read picked image');
    await expect(
      launchPickerWithRecovery('onboarding-doc', undefined, () => Promise.reject(failure)),
    ).rejects.toBe(failure);
    expect(storage.has(MARKER_KEY)).toBe(false);
  });

  it('a picker that threw does not make the next launch report a process death', async () => {
    const first = await load();
    await first
      .launchPickerWithRecovery('onboarding-doc', undefined, () => Promise.reject(new Error('boom')))
      .catch(() => {});
    // The app is opened again: a new process, a fresh module.
    const next = await load();
    expect(await next.consumeRecoveredPickerAsset('onboarding-doc')).toBeNull();
    expect(sentry.captureMessage).not.toHaveBeenCalled();
  });
});

describe('the telemetry of a surviving marker', () => {
  function killedDuringPicker(flow = 'onboarding-doc') {
    storage.set(MARKER_KEY, JSON.stringify({ flow, meta: { docType: 'national_id' }, ts: Date.now() - 30_000 }));
  }
  function lastTags() {
    return sentry.captureMessage.mock.calls.at(-1)?.[1]?.tags;
  }

  it("says 'none' when expo-image-picker kept no pending result", async () => {
    killedDuringPicker();
    const { consumeRecoveredPickerAsset } = await load();
    expect(await consumeRecoveredPickerAsset('onboarding-doc')).toBeNull();
    expect(lastTags()).toEqual({ recovery_flow: 'onboarding-doc', recovery_recovered: 'no', recovery_pending: 'none' });
  });

  it("says 'canceled' when the person backed out of the picker", async () => {
    killedDuringPicker();
    picker.pending = { canceled: true, assets: null };
    const { consumeRecoveredPickerAsset } = await load();
    expect(await consumeRecoveredPickerAsset('onboarding-doc')).toBeNull();
    expect(lastTags()).toMatchObject({ recovery_recovered: 'no', recovery_pending: 'canceled' });
  });

  it("says 'error' when the picker itself failed", async () => {
    killedDuringPicker();
    picker.pending = { code: 'ERR_FAILED_TO_PICK_MEDIA', message: 'Failed to parse PhotoPicker result' };
    const { consumeRecoveredPickerAsset } = await load();
    expect(await consumeRecoveredPickerAsset('onboarding-doc')).toBeNull();
    expect(lastTags()).toMatchObject({ recovery_recovered: 'no', recovery_pending: 'error' });
  });

  // expo-image-picker reads the photo again to answer, so on Android it can also reject.
  it("says 'error' when reading the pending photo rejects, without the file's path", async () => {
    killedDuringPicker();
    picker.failure = Object.assign(new Error("Failed to read a file 'file:///cache/carnet-ana.jpg"), {
      code: 'ERR_FAILED_TO_READ_FILE',
    });
    const { consumeRecoveredPickerAsset } = await load();
    expect(await consumeRecoveredPickerAsset('onboarding-doc')).toBeNull();
    expect(sentry.captureMessage).toHaveBeenCalledTimes(1);
    expect(lastTags()).toEqual({ recovery_flow: 'onboarding-doc', recovery_recovered: 'no', recovery_pending: 'error' });
    expect(JSON.stringify(sentry.captureMessage.mock.calls)).not.toContain('carnet-ana');
    expect(storage.has(MARKER_KEY)).toBe(false);
  });

  it('recovers the photo, once, for the flow that asked for it', async () => {
    killedDuringPicker();
    const asset = { uri: 'file:///photo.jpg', width: 10, height: 10 };
    picker.pending = { canceled: false, assets: [asset] };
    const { consumeRecoveredPickerAsset } = await load();
    expect(await consumeRecoveredPickerAsset('vehicle-photo')).toBeNull();
    expect(await consumeRecoveredPickerAsset('onboarding-doc')).toEqual({ asset, meta: { docType: 'national_id' } });
    expect(await consumeRecoveredPickerAsset('onboarding-doc')).toBeNull();
    expect(lastTags()).toMatchObject({ recovery_recovered: 'yes', recovery_pending: 'asset' });
  });

  it('keeps a photo for the instance it was taken for, and gives it only to that one (00745)', async () => {
    // The driver was taking a photo of vehicle A when Android killed the app; he opens vehicle B first.
    storage.set(MARKER_KEY, JSON.stringify({ flow: 'edit-vehicle-photo', meta: { index: '0', target: 'A' }, ts: Date.now() - 30_000 }));
    const asset = { uri: 'file:///vehicle-a.jpg', width: 10, height: 10 };
    picker.pending = { canceled: false, assets: [asset] };
    const { consumeRecoveredPickerAsset } = await load();
    expect(await consumeRecoveredPickerAsset('edit-vehicle-photo', (meta) => meta.target === 'B')).toBeNull();
    expect(await consumeRecoveredPickerAsset('edit-vehicle-photo', (meta) => meta.target === 'A'))
      .toEqual({ asset, meta: { index: '0', target: 'A' } });
    expect(await consumeRecoveredPickerAsset('edit-vehicle-photo', () => true)).toBeNull();
  });

  it('takes back a photo whose screen went away, for the next screen of its vehicle (00745)', async () => {
    storage.set(MARKER_KEY, JSON.stringify({ flow: 'edit-vehicle-photo', meta: { index: '1', target: 'A' }, ts: Date.now() - 30_000 }));
    const asset = { uri: 'file:///vehicle-a.jpg', width: 10, height: 10 };
    picker.pending = { canceled: false, assets: [asset] };
    const { consumeRecoveredPickerAsset, restoreRecoveredPickerAsset } = await load();
    const taken = await consumeRecoveredPickerAsset('edit-vehicle-photo', (meta) => meta.target === 'A');
    expect(taken).toEqual({ asset, meta: { index: '1', target: 'A' } });
    restoreRecoveredPickerAsset('edit-vehicle-photo', taken!);
    expect(await consumeRecoveredPickerAsset('onboarding-doc')).toBeNull();
    expect(await consumeRecoveredPickerAsset('edit-vehicle-photo', (meta) => meta.target === 'B')).toBeNull();
    expect(await consumeRecoveredPickerAsset('edit-vehicle-photo', (meta) => meta.target === 'A')).toEqual(taken);
    expect(await consumeRecoveredPickerAsset('edit-vehicle-photo', () => true)).toBeNull();
    // Another asset waiting is not replaced.
    restoreRecoveredPickerAsset('edit-vehicle-photo', taken!);
    restoreRecoveredPickerAsset('avatar-edit', { asset: { ...asset, uri: 'file:///other.jpg' }, meta: {} });
    expect(await consumeRecoveredPickerAsset('avatar-edit')).toBeNull();
  });
});

describe('the passenger app copy', () => {
  // Per-app on purpose (it imports RN-only modules), so nothing but this keeps the two in step.
  it('is the same code as the driver one', () => {
    const read = (app: string) =>
      readFileSync(fileURLToPath(new URL(`../../../../${app}/src/lib/cameraRecovery.ts`, import.meta.url)), 'utf8')
        .replace(/^\/\/ Mirror of apps\/(client|driver)\/src\/lib\/cameraRecovery\.ts.*$/m, '');
    expect(read('client')).toBe(read('driver'));
  });
});
