// Screen tests — stand-in for expo-sharing: sharing is available and does nothing.
import { vi } from 'vitest';

export const isAvailableAsync = vi.fn(async () => true);
export const shareAsync = vi.fn(async () => undefined);
