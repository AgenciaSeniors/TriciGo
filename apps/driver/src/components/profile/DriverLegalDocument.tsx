import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Pressable, ActivityIndicator, ScrollView, Platform } from 'react-native';
import { usePageScheme } from '@/hooks/usePageScheme';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { WebView } from 'react-native-webview';
import { Screen, SCREEN_EDGES_NO_BOTTOM } from '@tricigo/ui/Screen';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@tricigo/ui/Text';
import { ProfileScreenHeader } from '@tricigo/ui/ProfileScreenHeader';
import { useTranslation } from '@tricigo/i18n';
import { midnightEmber, cubanLight, cubanDark, SCREEN_GUTTER } from '@tricigo/theme';
import { cmsService, type CmsContent } from '@tricigo/api/services/cms';

import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';

interface DriverLegalDocumentProps {
  slug: 'terms' | 'privacy';
  defaultTitle: string;
}

type ReadState = 'loading' | 'error' | { fallback: number } | { content: CmsContent };

// Both routes read the bilingual CMS row first (BUG-090). If neither body
// is readable, try the matching public document before offering Retry.
export function DriverLegalDocument({ slug, defaultTitle }: DriverLegalDocumentProps) {
  const insets = useSafeAreaInsets();
  const { t, i18n } = useTranslation('common');
  const colorScheme = usePageScheme();
  const isDark = colorScheme === 'dark';
  const palette = isDark ? cubanDark : cubanLight;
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

  const fallback = typeof result === 'object' && 'fallback' in result ? result.fallback : null;
  // A WebView can still report an error after Retry has started another read.
  const failFallback = () => {
    if (fallback === latestRead.current) setResult('error');
  };

  return (
    <Screen bg="cuban" padded={false} edges={SCREEN_EDGES_NO_BOTTOM}>
      <View style={{ flex: 1, backgroundColor: palette.bg.paper, paddingBottom: cmsBody ? 0 : insets.bottom }}>
        <View className="pt-4" style={{ paddingHorizontal: SCREEN_GUTTER }}>
          <ProfileScreenHeader
            title={headerTitle}
            onBack={() => router.back()}
            backAccessibilityLabel={t('back', { defaultValue: 'Volver' })}
            marginBottom={14}
          />
        </View>

        {result === 'loading' ? (
          <View className="flex-1 items-center justify-center">
            <ActivityIndicator size="large" color={midnightEmber.accent[500]} />
          </View>
        ) : cmsBody ? (
          // CMS body available → render natively (no WebView at all).
          // Paragraphs are split on blank lines to preserve authoring intent.
          <ScrollView
            className="flex-1"
            // The same margin as the header: the text started 3.5 dp to its right.
            contentContainerStyle={{ paddingHorizontal: SCREEN_GUTTER, paddingBottom: 48 + insets.bottom }}
            showsVerticalScrollIndicator={false}
          >
            {cmsBody.split(/\n\s*\n/).map((paragraph, idx) => (
              <Text
                key={idx}
                variant="body"
                style={{ color: isDark ? palette.ink.secondary : midnightEmber.screen.text.secondary, lineHeight: 22, marginBottom: 16 }}
              >
                {paragraph.trim()}
              </Text>
            ))}
          </ScrollView>
        ) : fallback !== null && Platform.OS !== 'web' ? (
          // Last-resort fallback: if CMS lookup failed, still show the
          // public web page so the user is never left with an empty view.
          <WebView
            key={fallback}
            source={{ uri: fallbackUrl }}
            style={{ flex: 1 }}
            startInLoadingState
            renderLoading={() => (
              <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: palette.bg.paper }}>
                <ActivityIndicator size="large" color={midnightEmber.accent[500]} />
              </View>
            )}
            onError={failFallback}
            onHttpError={failFallback}
          />
        ) : (
          // It scrolls: with large text on a small phone the link and Retry covered the message.
          <ScrollView
            className="flex-1"
            contentContainerStyle={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: SCREEN_GUTTER, paddingBottom: SCREEN_GUTTER }}
          >
            <Ionicons name="cloud-offline-outline" size={48} color={midnightEmber.screen.text.tertiary} />
            <Text variant="body" color="tertiary" className="mt-4 mb-4 text-center">
              {t('load_error', { defaultValue: 'No se pudo cargar el contenido. Verifica tu conexión.' })}
            </Text>
            {/* The public site forbids framing, so the document opens in its own tab and Retry stays in this one. */}
            {Platform.OS === 'web' && (
              <a
                href={fallbackUrl}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  color: palette.ink.primary, textAlign: 'center', textDecorationLine: 'underline',
                  display: 'flex', alignItems: 'center', minHeight: 44, marginBottom: 12,
                }}
              >
                {defaultTitle} · {new URL(fallbackUrl).hostname}
              </a>
            )}
            <Pressable
              accessibilityRole="button"
              onPress={loadCms}
              className="px-6 py-3 rounded-xl"
              style={{ backgroundColor: midnightEmber.accent[500], minHeight: 48, justifyContent: 'center' }}
            >
              {/* The orange is the same in both themes, so its label is too: `color="primary"` turns white in the dark one, 3.2:1. */}
              <Text variant="body" className="font-semibold text-center" style={{ color: midnightEmber.screen.text.onAccent }}>
               {t('retry', { defaultValue: 'Reintentar' })}
              </Text>
            </Pressable>
          </ScrollView>
        )}
      </View>
    </Screen>
  );
}
