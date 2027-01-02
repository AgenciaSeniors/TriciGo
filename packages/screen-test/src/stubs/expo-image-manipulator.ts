// Screen tests — stand-in for expo-image-manipulator: returns the image as is.
import { vi } from 'vitest';

export const manipulateAsync = vi.fn(async (uri: string) => ({ uri, width: 100, height: 100 }));
export const SaveFormat = { JPEG: 'jpeg', PNG: 'png', WEBP: 'webp' };
