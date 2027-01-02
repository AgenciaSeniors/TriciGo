import React, { useEffect, useState } from 'react';
import { View, ActivityIndicator, Alert } from 'react-native';
import { useLocalSearchParams, router } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Screen } from '@tricigo/ui/Screen';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { useTranslation } from '@tricigo/i18n';
import { referralService } from '@tricigo/api';
import type { InviteCodeResult } from '@tricigo/api';
import { referralErrorKey } from '@/lib/referralErrorText';
import { useAuthStore } from '@/stores/auth.store';
import { colors } from '@tricigo/theme';

const PENDING_REFERRAL_KEY = 'pending_referral_code';

/**
 * Deep link handler for referral URLs.
 * URL: tricigo://refer/{code} or https://tricigo.com/refer/{code}
 *
 * The code goes through referralService.applyInviteCode (00619): a friend's
 * referral code or an acquisition code (influencer, QR bag, ...).
 *
 * If authenticated: applies the code immediately.
 * If not authenticated: saves code to AsyncStorage for later application after login.
 */
export default function ReferralDeepLinkScreen() {
  const { code } = useLocalSearchParams<{ code: string }>();
  const { t } = useTranslation('common');
  const userId = useAuthStore((s) => s.user?.id);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const [applying, setApplying] = useState(false);
  const [applied, setApplied] = useState<InviteCodeResult['kind'] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!code) return;

    if (!isAuthenticated) {
      // Save code for later, redirect to login
      AsyncStorage.setItem(PENDING_REFERRAL_KEY, code).then(() => {
        router.replace('/(auth)/login');
      });
      return;
    }

    // Authenticated — apply immediately
    let cancelled = false;
    setApplying(true);

    async function apply() {
      try {
        const result = await referralService.applyInviteCode(userId!, code!);
        if (!cancelled) {
          setApplied(result.kind);
          // Navigate to home after a brief moment
          setTimeout(() => router.replace('/(tabs)'), 2000);
        }
      } catch (err) {
        if (!cancelled) {
          const key = referralErrorKey(err);
          const msg = key ? t(key) : err instanceof Error ? err.message : t('profile.referral_error');
          setError(msg);
        }
      } finally {
        if (!cancelled) setApplying(false);
      }
    }

    apply();
    return () => { cancelled = true; };
  }, [code, isAuthenticated, userId]);

  if (applied) {
    return (
      <Screen bg="cuban" padded>
        <View className="flex-1 items-center justify-center">
          <View className="w-20 h-20 rounded-full bg-success items-center justify-center mb-4">
            <Text variant="h1" color="inverse">✓</Text>
          </View>
          {applied === 'source' ? (
            <Text variant="h3" className="mb-2 text-center">
              {t('profile.invite_code_source_applied', { defaultValue: '¡Gracias! Ya sabemos cómo nos conociste.' })}
            </Text>
          ) : (
            <>
              <Text variant="h3" className="mb-2">
                {t('rider:deeplink.referral_applied_title', { defaultValue: '¡Código de referido aplicado!' })}
              </Text>
              <Text variant="body" color="secondary" className="text-center">
                {t('profile.referral_success_message', { defaultValue: 'Código aplicado exitosamente. Recibirás tu bono pronto.' })}
              </Text>
            </>
          )}
        </View>
      </Screen>
    );
  }

  if (error) {
    return (
      <Screen bg="cuban" padded>
        <View className="flex-1 items-center justify-center">
          <Text variant="h3" className="mb-2">
            {t('errors.generic_title', { defaultValue: 'Error' })}
          </Text>
          <Text variant="body" color="secondary" className="mb-6 text-center">
            {error}
          </Text>
          <Button
            title={t('rider:deeplink.referral_enter_manually', { defaultValue: 'Ingresar código manualmente' })}
            onPress={() => router.replace('/profile/referral')}
            size="lg"
          />
        </View>
      </Screen>
    );
  }

  return (
    <Screen bg="cuban" padded>
      <View className="flex-1 items-center justify-center">
        <ActivityIndicator size="large" color={colors.brand.orange} />
        <Text variant="body" color="secondary" className="mt-4">
          {t('deeplink.applying_referral', { defaultValue: 'Aplicando código de referido...' })}
        </Text>
      </View>
    </Screen>
  );
}
