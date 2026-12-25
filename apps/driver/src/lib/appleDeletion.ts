// ============================================================
// TriciGo Driver — Apple, right before deleting the account
//
// Apple asks apps to revoke Sign in with Apple when the account is deleted. The
// server does it (delete-account), and for that it needs a fresh code: on an
// iPhone, Apple's sheet gives one. Without a code (Android, a cancelled sheet,
// an error) the person is told how to remove TriciGo from their Apple Account,
// and can delete the account anyway. If the server had the code and could not
// revoke, they are told after the deletion.
// Mirrored by apps/client/src/lib/appleDeletion.ts.
// ============================================================

import { Alert } from 'react-native';
import * as AppleAuthentication from 'expo-apple-authentication';
import { authService } from '@tricigo/api';
import { i18n } from '@tricigo/i18n';

/** What `authService.deleteAccount` takes: the code, and the app whose sheet gave it. */
type AppleCode = { code: string; app: 'driver' };

async function askApple(): Promise<AppleCode | null> {
  try {
    if (!(await AppleAuthentication.isAvailableAsync())) return null;
    const { authorizationCode } = await AppleAuthentication.signInAsync({ requestedScopes: [] });
    return authorizationCode ? { code: authorizationCode, app: 'driver' } : null;
  } catch {
    return null; // Cancelled, or Apple failed.
  }
}

function confirmWithoutApple(): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(
      i18n.t('profile.apple_revoke_title', { ns: 'common' }),
      i18n.t('profile.apple_revoke_msg', { ns: 'common' }),
      [
        { text: i18n.t('cancel', { ns: 'common' }), style: 'cancel', onPress: () => resolve(false) },
        { text: i18n.t('profile.delete_account', { ns: 'common' }), style: 'destructive', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

/** Deletes the account. False when the person stopped at the Apple step; a refusal throws, as in authService. */
export async function deleteAccountWithApple(): Promise<boolean> {
  let apple: AppleCode | null = null;
  if (await authService.hasAppleIdentity()) {
    apple = await askApple();
    if (!apple && !(await confirmWithoutApple())) return false;
  }
  const { appleRevoked } = await authService.deleteAccount(apple ?? undefined);
  if (apple && !appleRevoked) {
    Alert.alert(i18n.t('profile.apple_revoke_title', { ns: 'common' }), i18n.t('profile.apple_revoke_after', { ns: 'common' }));
  }
  return true;
}
