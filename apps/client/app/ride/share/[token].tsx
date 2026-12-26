import React, { useEffect, useState } from 'react';
import { View, ActivityIndicator } from 'react-native';
import { useLocalSearchParams, router } from 'expo-router';
import { Screen } from '@tricigo/ui/Screen';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { useTranslation } from '@tricigo/i18n';
import { rideService } from '@tricigo/api';
import { colors } from '@tricigo/theme';

/**
 * Deep link handler for shared ride URLs.
 * URL: tricigo://ride/share/{token} or https://tricigo.com/ride/share/{token}
 *
 * Looks up the ride by share_token and redirects to the ride detail screen.
 */
export default function RideShareTokenScreen() {
  const { token } = useLocalSearchParams<{ token: string }>();
  // Each link owns its own lookup, including when the navigator reuses the route.
  return <SharedRideLookup key={token} token={token} />;
}

function SharedRideLookup({ token }: { token?: string }) {
  const { t } = useTranslation('rider');
  const [error, setError] = useState<'missing' | 'unavailable' | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!token) {
      setError('missing');
      return;
    }

    let cancelled = false;

    async function resolve() {
      try {
        const ride = await rideService.getRideByShareToken(token!);
        if (cancelled) return;
        if (ride) {
          // Replace so back button doesn't return to this loading screen
          router.replace(`/ride/${ride.id}`);
        } else {
          setError('missing');
        }
      } catch {
        if (!cancelled) setError('unavailable');
      }
    }

    resolve();
    return () => { cancelled = true; };
  }, [token, attempt]);

  if (error) {
    return (
      <Screen bg="cuban" padded>
        <View className="flex-1 items-center justify-center">
          <Text variant="h3" className="mb-2">
            {error === 'missing' ? t('deeplink.ride_not_found') : t('deeplink.lookup_failed')}
          </Text>
          <Text variant="body" color="secondary" className="mb-6 text-center">
            {error === 'missing' ? t('deeplink.ride_not_found_desc') : t('deeplink.lookup_retry')}
          </Text>
          {error === 'unavailable' && (
            <Button
              title={t('common:retry')}
              onPress={() => {
                setError(null);
                setAttempt(previous => previous + 1);
              }}
              size="lg"
              className="mb-3"
            />
          )}
          {/* The way out, not the main action, while the link can be asked for again. */}
          <Button
            title={t('common.go_home', { defaultValue: 'Ir al inicio' })}
            variant={error === 'unavailable' ? 'ghost' : 'primary'}
            onPress={() => router.replace('/(tabs)')}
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
          {t('deeplink.loading', { defaultValue: 'Cargando...' })}
        </Text>
      </View>
    </Screen>
  );
}
