import React from 'react';
import { Pressable, ScrollView, StatusBar } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useColorScheme } from 'nativewind';
import { colors, cubanDark, cubanLight, spacing } from '@tricigo/theme';
import { Link, useIsFocused } from 'expo-router';
import { Text } from '@tricigo/ui/Text';
import { useTranslation } from '@tricigo/i18n';

export default function NotFoundScreen() {
  const { t } = useTranslation('common');
  const { colorScheme } = useColorScheme();
  const focused = useIsFocused();
  const dark = colorScheme === 'dark';
  const palette = dark ? cubanDark : cubanLight;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: palette.bg.paper }}>
      {focused && <StatusBar barStyle={dark ? 'light-content' : 'dark-content'} />}
      <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: spacing[5] }}>
        <Text style={{ color: palette.ink.secondary, textAlign: 'center' }}>404</Text>
        <Text
          accessibilityRole="header"
          style={{
            color: palette.ink.primary, textAlign: 'center', marginTop: spacing[2], marginBottom: spacing[4],
            fontFamily: 'BricolageGrotesque_700Bold', fontSize: 24, lineHeight: 30,
          }}
        >
          {t('not_found.title', { defaultValue: 'Página no encontrada' })}
        </Text>
        <Link href="/(tabs)" asChild>
          <Pressable
            accessibilityRole="link"
            style={{ alignSelf: 'center', maxWidth: '100%', minHeight: 48, justifyContent: 'center', paddingHorizontal: spacing[3] }}
          >
            <Text style={{ color: colors.primary[dark ? 500 : 700], textAlign: 'center' }}>
              {t('auth.back_to_home', { defaultValue: 'Volver al inicio' })}
            </Text>
          </Pressable>
        </Link>
      </ScrollView>
    </SafeAreaView>
  );
}
