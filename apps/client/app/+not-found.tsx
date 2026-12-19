import React from 'react';
import { Pressable, View } from 'react-native';
import { useColorScheme } from 'nativewind';
import { colors } from '@tricigo/theme';
import { Link } from 'expo-router';
import { Text } from '@tricigo/ui/Text';
import { useTranslation } from '@tricigo/i18n';

export default function NotFoundScreen() {
  const { t } = useTranslation('common');
  const { colorScheme } = useColorScheme();
  return (
    <View className="flex-1 items-center justify-center bg-white dark:bg-neutral-900">
      <Text variant="h3">404</Text>
      <Text variant="body" color="secondary" className="mt-2 mb-4">
        {t('not_found.title', { defaultValue: 'Página no encontrada' })}
      </Text>
      <Link href="/(tabs)" asChild>
        <Pressable accessibilityRole="link" style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 12 }}>
          <Text variant="body" color="accent" style={{ color: colors.primary[colorScheme === 'dark' ? 500 : 700] }}>
            {t('auth.back_to_home', { defaultValue: 'Volver al inicio' })}
          </Text>
        </Pressable>
      </Link>
    </View>
  );
}
