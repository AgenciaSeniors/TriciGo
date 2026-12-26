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
import { ArticleBody } from '@tricigo/ui/ArticleBody';
import { BottomSheet } from '@tricigo/ui/BottomSheet';
import { useTranslation } from '@tricigo/i18n';
import { midnightEmber, cubanLight, cubanDark, colors, SCREEN_GUTTER } from '@tricigo/theme';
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

  // A post can have some fields in one language only, or left as spaces: each one falls back to
  // the other language on its own. A title or a body is never blank while it exists in either.
  const localized = (es: string, en: string) => {
    const [preferred, other] = lang === 'en' ? [en, es] : [es, en];
    return [preferred, other].find((text) => text?.trim()) ?? '';
  };
  const getTitle = (post: BlogPost) => localized(post.title_es, post.title_en);
  const getExcerpt = (post: BlogPost) => localized(post.excerpt_es, post.excerpt_en);
  const getBody = (post: BlogPost) => localized(post.body_es, post.body_en);

  return (
    <Screen
      scroll
      bg="cuban"
      padded={false}
      edges={SCREEN_EDGES_NO_BOTTOM}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); reload(); }} tintColor={colors.brand.orange} />}
      // The paper reaches both edges: inside a padded Screen it left a white strip on each side (TG-7).
      style={{ backgroundColor: palette.bg.paper, paddingHorizontal: SCREEN_GUTTER, paddingBottom: insets.bottom }}
    >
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
                accessibilityRole="button"
                onPress={() => setSelectedPost(post)}
                className="rounded-2xl p-4 mb-3"
                style={{ backgroundColor: palette.bg.elev1, borderWidth: 1, borderColor: isDark ? cubanDark.border : midnightEmber.screen.line.default }}
              >
                {post.published_at && (
                  <Text variant="caption" color="tertiary" className="mb-1">
                    {formatTimestamp(post.published_at, 'absolute')}
                  </Text>
                )}
                <Text variant="body" color="primary" className="font-semibold">{getTitle(post)}</Text>
                {getExcerpt(post) ? (
                  <Text variant="bodySmall" color="secondary" numberOfLines={2} className="mt-1">{getExcerpt(post)}</Text>
                ) : null}
              </Pressable>
            ))}
          </StaggeredList>
        )}
      </View>

      {/* Post detail — in-app reader (no external URL on blog_posts). */}
      <BottomSheet visible={!!selectedPost} onClose={() => setSelectedPost(null)}>
        {selectedPost && (
          <ScrollView style={{ maxHeight: 500 }}>
            <Text variant="h3" color="primary" accessibilityRole="header" className="mb-2">{getTitle(selectedPost)}</Text>
            {selectedPost.published_at && (
              <Text variant="caption" color="tertiary" className="mb-4">
                {formatTimestamp(selectedPost.published_at, 'absolute')}
              </Text>
            )}
            <ArticleBody body={getBody(selectedPost)} />
          </ScrollView>
        )}
      </BottomSheet>
    </Screen>
  );
}
