// Screen tests — stand-in for expo-document-picker: the person cancels.
import { vi } from 'vitest';

export const getDocumentAsync = vi.fn(async () => ({ canceled: true, assets: null }));
