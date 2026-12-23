import React, { useState, useEffect, useCallback, useRef } from 'react';
import { View, Pressable, RefreshControl, ScrollView } from 'react-native';
import { usePageScheme } from '@/hooks/usePageScheme';
import { router } from 'expo-router';
import i18next from 'i18next';
import { Screen, SCREEN_EDGES_NO_BOTTOM } from '@tricigo/ui/Screen';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@tricigo/ui/Text';
import { EmptyState } from '@tricigo/ui/EmptyState';
import { SkeletonCard } from '@tricigo/ui/Skeleton';
import { ProfileScreenHeader } from '@tricigo/ui/ProfileScreenHeader';
import { BottomSheet } from '@tricigo/ui/BottomSheet';
import { useTranslation } from '@tricigo/i18n';
import { midnightEmber, cubanLight, cubanDark, colors } from '@tricigo/theme';
import { StaggeredList } from '@tricigo/ui/AnimatedCard';
import { blogService } from '@tricigo/api';
import type { BlogPost } from '@tricigo/api';
import { logger, formatTimestamp } from '@tricigo/utils';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';

export default function BlogScreen() {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation('common');
  const colorScheme = usePageScheme();
  const isDark = colorScheme === 'dark';
  const palette = isDark ? cubanDark : cubanLight;
  // Posts are bilingual (title_es/en, excerpt_es/en, body_es/en); pick the
  // active app language, defaulting to Spanish for any non-en locale.
  const lang = i18next.language === 'en' ? 'en' : 'es';

  const [posts, setPosts] = useState<BlogPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [failed, setFailed] = useState(false);
  const latestRead = useRef(0);
  const [selectedPost, setSelectedPost] = useState<BlogPost | null>(null);

  // Use the shared blogService (same as the rider + web apps), which filters
  // on the real `is_published` column. The previous direct query filtered on
  // a non-existent `audience` column, so it always returned 0 rows.
  const fetchPosts = useCallback(async () => {
    const request = ++latestRead.current;
    setFailed(false);
    setLoading(true);
    try {
      const data = await blogService.getPublishedPosts(0, 20);
      if (request !== latestRead.current) return;
      setPosts(data);
      // The reader may have closed or switched articles during the refresh.
      setSelectedPost(current => current && (data.find(post => post.id === current.id) ?? null));
    } catch (err) {
      if (request !== latestRead.current) return;
      setFailed(true);
      logger.warn('[Blog] Failed to load:', { error: String(err) });
    } finally {
      if (request === latestRead.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => () => { latestRead.current += 1; }, []);
  const reload = useCallback(() => { void fetchPosts(); }, [fetchPosts]);
  useRefreshOnFocus(reload);

  // A publication may have a translated summary but no translated title or body.
  const localized = (es: string, en: string) => {
    const preferred = lang === 'en' ? en : es;
    const fallback = lang === 'en' ? es : en;
    return preferred?.trim() ? preferred : fallback?.trim() ? fallback : '';
  };
  const getTitle = (post: BlogPost) => localized(post.title_es, post.title_en);
  const getExcerpt = (post: BlogPost) => localized(post.excerpt_es, post.excerpt_en);
  const getBody = (post: BlogPost) => localized(post.body_es, post.body_en);

  return (
    <Screen
      scroll
      bg={isDark ? 'dark' : 'white'}
      statusBarStyle={isDark ? 'light-content' : 'dark-content'}
      padded
      edges={SCREEN_EDGES_NO_BOTTOM}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); reload(); }} tintColor={colors.brand.orange} />}
    >
      <View style={{ flex: 1, backgroundColor: palette.bg.paper, paddingBottom: insets.bottom }}>
      <View className="pt-4 pb-8">
        <ProfileScreenHeader
          title={t('profile.blog', { defaultValue: 'Blog' })}
          onBack={() => router.back()}
          backAccessibilityLabel={t('back', { defaultValue: 'Volver' })}
        />

        {loading && posts.length === 0 && (
          <View className="gap-3">
            <SkeletonCard />
            <SkeletonCard />
            <SkeletonCard />
          </View>
        )}

        {failed && (
          <EmptyState
            compact
            icon="cloud-offline-outline"
            title={t('load_error')}
            action={{ label: t('retry'), onPress: reload }}
          />
        )}

        {!loading && !failed && posts.length === 0 && (
          <EmptyState
            icon="newspaper-outline"
            title={t('profile.no_posts', { defaultValue: 'Sin artículos aún' })}
            description={t('profile.no_posts_desc', { defaultValue: 'Próximamente encontrarás noticias y consejos aquí.' })}
          />
        )}

        {posts.length > 0 && (
          <StaggeredList staggerDelay={80}>
            {posts.map((post) => (
              <Pressable
                key={post.id}
                onPress={() => setSelectedPost(post)}
                className="rounded-2xl p-4 mb-3"
                style={{ backgroundColor: midnightEmber.screen.bg.surface, borderWidth: 1, borderColor: midnightEmber.screen.line.default }}
              >
                {post.published_at && (
                  <Text variant="caption" style={{ color: midnightEmber.screen.text.tertiary }} className="mb-1">
                    {formatTimestamp(post.published_at, 'absolute')}
                  </Text>
                )}
                <Text variant="body" color="primary" className="font-semibold mb-1">{getTitle(post)}</Text>
                <Text variant="bodySmall" color="secondary" numberOfLines={2}>{getExcerpt(post)}</Text>
              </Pressable>
            ))}
          </StaggeredList>
        )}
      </View>
      </View>

      {/* Post detail — in-app reader (no external URL on blog_posts). */}
      <BottomSheet visible={!!selectedPost} onClose={() => setSelectedPost(null)}>
        {selectedPost && (
          <ScrollView style={{ maxHeight: 500 }}>
            <Text variant="h3" color="primary" className="mb-2">{getTitle(selectedPost)}</Text>
            {selectedPost.published_at && (
              <Text variant="caption" color="tertiary" className="mb-4">
                {formatTimestamp(selectedPost.published_at, 'absolute')}
              </Text>
            )}
            <Text variant="body" color="primary" className="leading-6">{getBody(selectedPost)}</Text>
          </ScrollView>
        )}
      </BottomSheet>
    </Screen>
  );
}
