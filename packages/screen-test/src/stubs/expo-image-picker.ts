// Screen tests — stand-in for expo-image-picker: the person cancels.
import { vi } from 'vitest';

export const launchImageLibraryAsync = vi.fn(async () => ({ canceled: true, assets: null }));
export const launchCameraAsync = vi.fn(async () => ({ canceled: true, assets: null }));
export const requestMediaLibraryPermissionsAsync = vi.fn(async () => ({ status: 'granted', granted: true, canAskAgain: true }));
export const requestCameraPermissionsAsync = vi.fn(async () => ({ status: 'granted', granted: true, canAskAgain: true }));
export const getMediaLibraryPermissionsAsync = vi.fn(async () => ({ status: 'granted', granted: true, canAskAgain: true }));
export const getCameraPermissionsAsync = vi.fn(async () => ({ status: 'granted', granted: true, canAskAgain: true }));
export const MediaTypeOptions = { Images: 'Images', Videos: 'Videos', All: 'All' };
export const CameraType = { front: 'front', back: 'back' };
