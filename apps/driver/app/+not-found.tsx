import React from 'react';
import { Pressable, ScrollView, StatusBar } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Link, useIsFocused } from 'expo-router';
import { Text } from '@tricigo/ui/Text';
import { useTranslation } from '@tricigo/i18n';
import { colors, midnightEmber } from '@tricigo/theme';
import { usePageScheme } from '@/hooks/usePageScheme';

export default function NotFoundScreen() {
  const { t } = useTranslation('common');
  const focused = useIsFocused();
  const dark = usePageScheme() === 'dark';
  const page = dark ? midnightEmber.map : midnightEmber.screen;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: page.bg.canvas }}>
      {focused && <StatusBar barStyle={dark ? 'light-content' : 'dark-content'} />}
      <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 20 }}>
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
            borderRadius: midnightEmber.radius.card, backgroundColor: midnightEmber.accent[500],
          }}>
            <Text style={{
              color: colors.neutral[950], fontFamily: 'Inter_600SemiBold',
              fontSize: 16, lineHeight: 24, textAlign: 'center',
            }}>
              {t('auth.back_to_home', { defaultValue: 'Volver al inicio' })}
            </Text>
          </Pressable>
        </Link>
      </ScrollView>
    </SafeAreaView>
  );
}
