// Screen tests — stand-in for expo-web-browser: no browser opens.
import { vi } from 'vitest';

export const openAuthSessionAsync = vi.fn(async () => ({ type: 'cancel' as const }));
export const openBrowserAsync = vi.fn(async () => ({ type: 'cancel' as const }));
export const maybeCompleteAuthSession = vi.fn(() => ({ type: 'failed' as const }));
export const dismissBrowser = vi.fn();
export const dismissAuthSession = vi.fn();
export const WebBrowserResultType = { CANCEL: 'cancel', DISMISS: 'dismiss', OPENED: 'opened', LOCKED: 'locked' } as const;
export const warmUpAsync = vi.fn(async () => undefined);
export const coolDownAsync = vi.fn(async () => undefined);
