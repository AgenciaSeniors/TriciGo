import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, ActivityIndicator, ScrollView, Pressable, Platform } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { WebView } from 'react-native-webview';
import { Screen, SCREEN_EDGES_NO_BOTTOM } from '@tricigo/ui/Screen';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ScreenHeader } from '@tricigo/ui/ScreenHeader';
import { Text } from '@tricigo/ui/Text';
import { useTranslation } from '@tricigo/i18n';
import { colors, SCREEN_GUTTER, SCREEN_HEADER_TOP } from '@tricigo/theme';
import { cmsService, type CmsContent } from '@tricigo/api/services/cms';
import { useTokens } from '@/hooks/useTokens';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';

interface LegalDocumentProps {
  slug: 'terms' | 'privacy';
  defaultTitle: string;
}

type ReadState = 'loading' | 'error' | { fallback: number } | { content: CmsContent };

// Both routes read the bilingual CMS row first (BUG-090). If neither body
// is readable, try the matching public document before offering Retry.
export function LegalDocument({ slug, defaultTitle }: LegalDocumentProps) {
  const insets = useSafeAreaInsets();
  const { t, i18n } = useTranslation('common');
  const tokens = useTokens();
  const fallbackUrl = `https://tricigo.com/${slug}`;
  const latestRead = useRef(0);
  const [result, setResult] = useState<ReadState>('loading');

  const loadCms = useCallback(async () => {
    const attempt = ++latestRead.current;
    // Keep the current paragraphs mounted while checking for updates on focus.
    setResult(prev => typeof prev === 'object' && 'content' in prev ? prev : 'loading');
    const content = await cmsService.getContent(slug).catch(() => null);
    if (latestRead.current !== attempt) return;
    if (content && (content.body_es?.trim() || content.body_en?.trim())) {
      setResult({ content });
    } else {
      setResult({ fallback: attempt });
    }
  }, [slug]);

  useEffect(() => () => { latestRead.current++; }, []);
  useRefreshOnFocus(loadCms);

  const content = typeof result === 'object' && 'content' in result ? result.content : null;
  const isEn = i18n.language?.startsWith('en');
  const localized = (es?: string, en?: string) =>
    (isEn ? en?.trim() : es?.trim()) || (isEn ? es?.trim() : en?.trim());
  const headerTitle = localized(content?.title_es, content?.title_en) || defaultTitle;
  const cmsBody = localized(content?.body_es, content?.body_en);

  const body = (() => {
    if (result === 'loading') {
      return (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator size="large" color={colors.brand.orange} />
        </View>
      );
    }
    if (cmsBody) {
      return (
        <ScrollView
          className="flex-1"
          // On the web the screen has the side margin already.
          style={Platform.OS === 'web' ? undefined : { paddingHorizontal: SCREEN_GUTTER }}
          contentContainerStyle={{ paddingBottom: 48 + insets.bottom }}
          showsVerticalScrollIndicator={false}
        >
          {cmsBody.split(/\n\s*\n/).map((paragraph, idx) => (
            <Text
              key={idx}
              variant="body"
              style={{ color: tokens.ink.primary, lineHeight: 22, marginBottom: 16 }}
            >
              {paragraph.trim()}
            </Text>
          ))}
        </ScrollView>
      );
    }
    if (Platform.OS !== 'web' && typeof result === 'object' && 'fallback' in result) {
      // A native error from a previous WebView can arrive after a retry.
      const failed = () => {
        if (latestRead.current === result.fallback) setResult('error');
      };
      return (
        <WebView
          key={result.fallback}
          source={{ uri: fallbackUrl }}
          style={{ flex: 1 }}
          onError={failed}
          onHttpError={failed}
        />
      );
    }
    return (
      <View className="flex-1 items-center justify-center px-6">
        <Ionicons name="cloud-offline-outline" size={48} color={colors.neutral[500]} />
        <Text variant="body" color="tertiary" className="mt-4 mb-4 text-center">
          {t('load_error', { defaultValue: 'No se pudo cargar el contenido. Verifica tu conexión.' })}
        </Text>
        {/* The public pages forbid framing. Keep Retry available in this tab. */}
        {Platform.OS === 'web' && (
          <a
            href={fallbackUrl}
            target="_blank"
            rel="noopener noreferrer"
            style={{ color: tokens.ink.primary, textAlign: 'center', padding: 12, marginBottom: 12 }}
          >
            {defaultTitle} · {new URL(fallbackUrl).hostname}
          </a>
        )}
        <Pressable
          accessibilityRole="button"
          onPress={() => void loadCms()}
          className="px-6 py-3 rounded-xl"
          style={{ backgroundColor: colors.brand.orange }}
        >
          <Text variant="body" style={{ color: colors.neutral[950] }} className="font-semibold">
            {t('retry', { defaultValue: 'Reintentar' })}
          </Text>
        </Pressable>
      </View>
    );
  })();

  if (Platform.OS === 'web') {
    return (
      <Screen bg="cuban" padded edges={cmsBody ? SCREEN_EDGES_NO_BOTTOM : undefined}>
        <View className="pt-4 flex-1">
          <ScreenHeader title={headerTitle} onBack={() => router.back()} />
          {body}
        </View>
      </Screen>
    );
  }

  return (
    <Screen bg="cuban" padded={false} edges={cmsBody ? SCREEN_EDGES_NO_BOTTOM : undefined}>
      <View style={{ paddingTop: SCREEN_HEADER_TOP, paddingHorizontal: SCREEN_GUTTER }}>
        <ScreenHeader title={headerTitle} onBack={() => router.back()} />
      </View>
      {body}
    </Screen>
  );
}
