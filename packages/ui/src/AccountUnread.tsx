import React, { useEffect, useState } from 'react';
import { StatusBar, View } from 'react-native';
import { useColorScheme } from 'nativewind';
import Toast from 'react-native-toast-message';
import { useTranslation } from '@tricigo/i18n';
import { Button } from './Button';
import { ErrorState } from './ErrorState';

/** How long after an answer that did not come the account is asked for again. */
const RETRY_MS = 4000;

export interface AccountUnreadProps {
  /** Reads the account again. It never throws: when it works, the app takes this screen away. */
  onRetry: () => Promise<void>;
  /** Answers whether they signed out. Without an answer of the server, they did not. */
  onSignOut: () => Promise<boolean>;
  /** Over a dark background in both themes (the driver's app). */
  forceDark?: boolean;
}

/**
 * There is a session, and its account could not be read (TG-501). The app used to show the login, as
 * if the person had signed out: now it says so, asks again by itself and lets them sign out.
 */
export function AccountUnread({ onRetry, onSignOut, forceDark = false }: AccountUnreadProps) {
  const { t } = useTranslation('common');
  const { colorScheme } = useColorScheme();
  const [busy, setBusy] = useState<'retry' | 'leave' | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let gone = false;
    const again = () => {
      timer = setTimeout(() => { void onRetry().then(() => { if (!gone) again(); }); }, RETRY_MS);
    };
    again();
    return () => { gone = true; clearTimeout(timer); };
  }, [onRetry]);

  const retry = async () => {
    setBusy('retry');
    await onRetry();
    setBusy(null);
  };
  const leave = async () => {
    setBusy('leave');
    if (!(await onSignOut())) Toast.show({ type: 'error', text1: t('errors.network') });
    setBusy(null);
  };

  return (
    <View style={{ width: '100%' }}>
      {/* The opening leaves the phone's clock white, and this screen is not inside a Screen. */}
      <StatusBar barStyle={forceDark || colorScheme === 'dark' ? 'light-content' : 'dark-content'} />
      <ErrorState
        icon="cloud-offline-outline"
        title={t('account_unread.title')}
        description={t('account_unread.body')}
        onRetry={() => { void retry(); }}
        retrying={busy === 'retry'}
        forceDark={forceDark}
      />
      <View style={{ alignItems: 'center' }}>
        <Button
          title={t('profile.logout')}
          variant="ghost"
          size="md"
          forceDark={forceDark}
          loading={busy === 'leave'}
          onPress={() => { void leave(); }}
        />
      </View>
    </View>
  );
}
