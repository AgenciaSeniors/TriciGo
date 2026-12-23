import React from 'react';
import { View, Image } from 'react-native';
import { usePageScheme } from '@/hooks/usePageScheme';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Screen, SCREEN_EDGES_NO_BOTTOM } from '@tricigo/ui/Screen';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@tricigo/ui/Text';
import { MenuRow } from '@tricigo/ui/MenuRow';
import { ProfileScreenHeader } from '@tricigo/ui/ProfileScreenHeader';
import { useTranslation } from '@tricigo/i18n';
import { midnightEmber, cubanLight, cubanDark, SCREEN_GUTTER } from '@tricigo/theme';
import Constants from 'expo-constants';

// Read the version from the build instead of hardcoding it. This was
// pinned at '1.0.0' while app.json had long moved on (1.3.0 at the time
// of writing), so the screen misreported the build to anyone who asked
// support "what version are you on?". The `?? '—'` avoids inventing a
// number if the manifest is somehow unavailable.
const APP_VERSION = Constants.expoConfig?.version ?? '—';

type RoutePath = Parameters<typeof router.push>[0];

export default function AboutScreen() {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation('common');
  const colorScheme = usePageScheme();
  const isDark = colorScheme === 'dark';
  const palette = isDark ? cubanDark : cubanLight;

  const links: { label: string; icon: React.ComponentProps<typeof Ionicons>['name']; route: RoutePath; iconBg: 'primary' | 'info' | 'success' }[] = [
    { label: t('profile.terms_of_service'), icon: 'document-text-outline', route: '/profile/terms', iconBg: 'primary' },
    { label: t('profile.privacy_policy'), icon: 'shield-outline', route: '/profile/privacy', iconBg: 'info' },
    { label: t('profile.blog', { defaultValue: 'Blog' }), icon: 'newspaper-outline', route: '/profile/blog', iconBg: 'success' },
  ];

  return (
    <Screen scroll bg={isDark ? 'dark' : 'white'} statusBarStyle={isDark ? 'light-content' : 'dark-content'} padded={false} edges={SCREEN_EDGES_NO_BOTTOM}>
      <View style={{ flex: 1, backgroundColor: palette.bg.paper, paddingHorizontal: SCREEN_GUTTER, paddingBottom: insets.bottom }}>
      <View className="pt-4">
        <ProfileScreenHeader
          title={t('profile.about_title')}
          onBack={() => router.back()}
          backAccessibilityLabel={t('back', { defaultValue: 'Volver' })}
        />

        {/* App info */}
        <View className="items-center mb-8">
          <View className="mb-3 rounded-2xl overflow-hidden" style={{ elevation: 6 }}>
            <Image
              source={require('../../assets/icon.png')}
              style={{ width: 80, height: 80, borderRadius: 16 }}
            />
          </View>
          <Text variant="h4" color="primary">{t('profile.driver_app_name', { defaultValue: 'TriciGo Conductor' })}</Text>
          <Text variant="bodySmall" color="secondary">
            {t('profile.version', { version: APP_VERSION })}
          </Text>
        </View>

        <View
          className="rounded-2xl p-4 mb-6"
          style={{
            backgroundColor: palette.bg.elev1,
            borderWidth: 1,
            borderColor: isDark ? cubanDark.border : midnightEmber.screen.line.default,
          }}
        >
          <Text variant="bodySmall" color="secondary" className="text-center">
            {t('profile.about_description', { defaultValue: 'TriciGo es la plataforma de transporte en triciclo para Cuba. Conectamos pasajeros con conductores de forma rápida y segura.' })}
          </Text>
        </View>

        {links.map((link, i) => (
          <MenuRow
            key={String(link.route)}
            icon={link.icon}
            label={link.label}
            iconBg={link.iconBg}
            onPress={() => router.push(link.route)}
            showBorder={i < links.length - 1}

          />
        ))}
      </View>
      </View>
    </Screen>
  );
}
