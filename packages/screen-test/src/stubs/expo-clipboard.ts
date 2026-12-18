// Screen tests — stand-in for expo-clipboard: copying succeeds and is recorded.
import { vi } from 'vitest';

export const setStringAsync = vi.fn(async (_text: string) => true);
export const getStringAsync = vi.fn(async () => '');
export const hasStringAsync = vi.fn(async () => false);
