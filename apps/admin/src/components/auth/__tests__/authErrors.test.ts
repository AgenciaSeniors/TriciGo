// ============================================================
// authErrors: every Supabase Auth error the panel's way in can get becomes a
// Spanish text that says what to do, and nothing reaches the screen in English.
// The errors are the real auth-js classes, built the way auth-js builds them.
// ============================================================

import { describe, expect, it } from 'vitest';
import {
  AuthApiError,
  AuthRetryableFetchError,
  AuthSessionMissingError,
  AuthUnknownError,
  AuthWeakPasswordError,
} from '@supabase/supabase-js';
import es from '../../../../../../packages/i18n/src/locales/es/admin.json';
import en from '../../../../../../packages/i18n/src/locales/en/admin.json';
import pt from '../../../../../../packages/i18n/src/locales/pt/admin.json';
import { AUTH_ERROR_KEYS, authErrorKey, loginParamErrorKey, type AuthErrorContext } from '../authErrors';

const api = (code: string | undefined, status = 400, message = 'Something in English') =>
  new AuthApiError(message, status, code);

describe('authErrorKey', () => {
  const cases: Array<[string, unknown, AuthErrorContext, string]> = [
    ['wrong password', api('invalid_credentials', 400, 'Invalid login credentials'), 'password', 'auth_errors.wrong_password'],
    ['blocked account (banned in GoTrue)', api('user_banned', 400, 'User is banned'), 'password', 'auth_errors.blocked'],
    ['blocked account through Google', api('user_banned'), 'google', 'auth_errors.blocked'],
    ['too many attempts (code)', api('over_request_rate_limit', 429, 'Request rate limit reached'), 'password', 'auth_errors.too_many_attempts'],
    ['too many attempts (only the 429)', api(undefined, 429), 'password', 'auth_errors.too_many_attempts'],
    ['too many reset e-mails', api('over_email_send_rate_limit', 429, 'For security purposes, you can only request this after 37 seconds.'), 'reset_request', 'auth_errors.too_many_attempts'],
    ['e-mail not confirmed', api('email_not_confirmed', 400, 'Email not confirmed'), 'password', 'auth_errors.email_not_confirmed'],
    ['invalid e-mail address', api('email_address_invalid'), 'reset_request', 'auth_errors.invalid_email'],
    ['no connection', new AuthRetryableFetchError('Failed to fetch', 0), 'password', 'auth_errors.network'],
    ['a 503', new AuthRetryableFetchError('Service Unavailable', 503), 'reset_request', 'auth_errors.network'],
    ['a 500 with a body', api('unexpected_failure', 500), 'password', 'auth_errors.network'],
    ['an aborted request (timeout)', new DOMException('The operation was aborted.', 'AbortError'), 'password', 'auth_errors.network'],
    ['same password', api('same_password', 422, 'New password should be different from the old password.'), 'password_update', 'auth_errors.same_password'],
    ['weak password', new AuthWeakPasswordError('Password is known to be weak', 422, ['pwned']), 'password_update', 'auth_errors.weak_password'],
    ['reset link session gone', new AuthSessionMissingError(), 'password_update', 'auth_errors.reset_link_expired'],
    ['reset link session expired', api('session_expired', 403), 'password_update', 'auth_errors.reset_link_expired'],
    ['unknown code on sign-in', api('some_future_code'), 'password', 'auth_errors.sign_in_failed'],
    ['no code at all on sign-in', api(undefined, 400), 'password', 'auth_errors.sign_in_failed'],
    ['a non-JSON answer', new AuthUnknownError('Unexpected token <', null), 'password', 'auth_errors.sign_in_failed'],
    ['Google provider off', api('provider_disabled', 400, 'Unsupported provider: provider is not enabled'), 'google', 'auth_errors.google_failed'],
    ['unknown on reset request', api('email_address_not_authorized'), 'reset_request', 'auth_errors.reset_request_failed'],
    ['unknown on password update', api('validation_failed', 422), 'password_update', 'auth_errors.password_update_failed'],
    ['a thrown string', 'boom', 'password', 'auth_errors.sign_in_failed'],
    ['null', null, 'google', 'auth_errors.google_failed'],
    // A code that only means something in another context falls to that context's generic text.
    ['same_password on sign-in', api('same_password', 422), 'password', 'auth_errors.sign_in_failed'],
    ['invalid_credentials on reset update', api('invalid_credentials'), 'password_update', 'auth_errors.password_update_failed'],
  ];

  it.each(cases)('%s', (_name, error, context, expected) => {
    expect(authErrorKey(error, context)).toBe(expected);
  });
});

describe('loginParamErrorKey', () => {
  it('maps the two reasons the panel sends to /login', () => {
    expect(loginParamErrorKey('unauthorized')).toBe('auth_errors.no_access');
    expect(loginParamErrorKey('oauth')).toBe('auth_errors.google_failed');
  });

  it('shows nothing for anything else, so a crafted link cannot add text', () => {
    for (const param of [null, undefined, '', 'Invalid login credentials', '<script>alert(1)</script>', 'UNAUTHORIZED']) {
      expect(loginParamErrorKey(param)).toBeNull();
    }
  });
});

describe('the texts', () => {
  const locales = { es, en, pt } as unknown as Record<string, Record<string, Record<string, string>>>;

  it.each(Object.keys(locales))('every key has a text in %s', (lang) => {
    for (const key of AUTH_ERROR_KEYS) {
      const [section, name] = key.split('.') as [string, string];
      expect(locales[lang]![section]?.[name], `${lang} ${key}`).toEqual(expect.any(String));
    }
  });

  it('the Spanish texts say what to do, without dashes and never in English', () => {
    for (const key of AUTH_ERROR_KEYS) {
      const [section, name] = key.split('.') as [string, string];
      const text = locales.es![section]![name]!;
      expect(text, key).not.toMatch(/[—–]/);
      expect(text, key).not.toBe(locales.en![section]![name]);
      expect(text.length, key).toBeGreaterThan(20);
    }
  });
});
