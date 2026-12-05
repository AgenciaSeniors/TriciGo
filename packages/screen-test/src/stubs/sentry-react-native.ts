// Screen tests — stand-in for @sentry/react-native: records nothing, sends
// nothing. Its real module loads React Native's own runtime.
import { vi } from 'vitest';
import type { ComponentType } from 'react';

export const init = vi.fn();
export const captureException = vi.fn();
export const captureMessage = vi.fn();
export const addBreadcrumb = vi.fn();
export const setUser = vi.fn();
export const setTag = vi.fn();
export const setContext = vi.fn();
export const withScope = vi.fn((fn: (scope: unknown) => void) => fn({ setTag: vi.fn(), setExtra: vi.fn(), setLevel: vi.fn() }));
export function wrap<T extends ComponentType<never>>(component: T): T {
  return component;
}
