// Screen tests — stand-in for expo-print: nothing is printed or written.
import { vi } from 'vitest';

export const printToFileAsync = vi.fn(async () => ({ uri: 'file:///screen-test/receipt.pdf', numberOfPages: 1 }));
export const printAsync = vi.fn(async () => undefined);
