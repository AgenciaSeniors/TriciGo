// Screen tests — stand-in for expo-apple-authentication: not available, as on
// Android.
import { vi } from 'vitest';

export const isAvailableAsync = vi.fn(async () => false);
export const signInAsync = vi.fn(async () => {
  throw Object.assign(new Error('Sign in with Apple is not available'), { code: 'ERR_REQUEST_CANCELED' });
});
export const AppleAuthenticationScope = { FULL_NAME: 0, EMAIL: 1 };
export const AppleAuthenticationButtonType = { SIGN_IN: 0, CONTINUE: 1 };
export const AppleAuthenticationButtonStyle = { WHITE: 0, BLACK: 2 };
export function AppleAuthenticationButton() {
  return null;
}
