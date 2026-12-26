import React from 'react';
import { Pressable, ScrollView, StatusBar } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Link, useIsFocused } from 'expo-router';
import { Text } from '@tricigo/ui/Text';
import { useHeldStatusBarIcons } from '@tricigo/ui/statusBarIcons';
import { useTranslation } from '@tricigo/i18n';
import { borderRadius, colors, cubanDark, cubanLight, midnightEmber, spacing } from '@tricigo/theme';
import { usePageScheme } from '@/hooks/usePageScheme';

export default function NotFoundScreen() {
  const { t } = useTranslation('common');
  const focused = useIsFocused();
  const heldIcons = useHeldStatusBarIcons();
  const dark = usePageScheme() === 'dark';
  const page = dark ? midnightEmber.map : midnightEmber.screen;
  // The paper of the tabs and the profile pages, where the button leads.
  const paper = (dark ? cubanDark : cubanLight).bg.paper;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: paper }}>
      {/* React Native keeps the bar style of the last mounted screen, so this one sets it only while it is in front. */}
      {focused && <StatusBar barStyle={heldIcons ?? (dark ? 'light-content' : 'dark-content')} />}
      <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: spacing[5] }}>
        <Text style={{
          color: page.text.secondary, fontFamily: 'JetBrainsMono_600SemiBold',
          fontSize: 16, lineHeight: 24, textAlign: 'center',
        }}>
          404
        </Text>
        <Text accessibilityRole="header" style={{
          color: page.text.primary, fontFamily: 'BricolageGrotesque_700Bold',
          fontSize: 24, lineHeight: 30, textAlign: 'center', marginTop: 8,
        }}>
          {t('not_found.title', { defaultValue: 'Página no encontrada' })}
        </Text>
        <Link href="/(tabs)" asChild>
          <Pressable accessibilityRole="link" style={{
            alignSelf: 'center', maxWidth: '100%', minHeight: 48, justifyContent: 'center',
            marginTop: 24, paddingVertical: 12, paddingHorizontal: 24,
            borderRadius: borderRadius.xl, backgroundColor: midnightEmber.accent[500],
          }}>
            <Text variant="body" className="font-semibold text-center" style={{ color: colors.neutral[950] }}>
              {t('auth.back_to_home', { defaultValue: 'Volver al inicio' })}
            </Text>
          </Pressable>
        </Link>
      </ScrollView>
    </SafeAreaView>
  );
}
