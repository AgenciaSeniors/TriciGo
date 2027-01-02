// Screen tests — stand-in for expo-file-system (and expo-file-system/legacy):
// files exist and are small.
import { vi } from 'vitest';

export const documentDirectory = 'file:///screen-test/documents/';
export const cacheDirectory = 'file:///screen-test/cache/';
export const getInfoAsync = vi.fn(async (uri: string) => ({ exists: true, uri, size: 1024, isDirectory: false, modificationTime: 0 }));
export const readAsStringAsync = vi.fn(async () => '');
export const writeAsStringAsync = vi.fn(async () => undefined);
export const deleteAsync = vi.fn(async () => undefined);
export const copyAsync = vi.fn(async () => undefined);
export const makeDirectoryAsync = vi.fn(async () => undefined);
export const EncodingType = { UTF8: 'utf8', Base64: 'base64' };
