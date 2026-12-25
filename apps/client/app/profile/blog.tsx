import React, { useEffect, useRef, useState, useCallback } from 'react';
import { View, FlatList, Pressable, RefreshControl } from 'react-native';
import { router } from 'expo-router';
import { Screen, SCREEN_EDGES_NO_BOTTOM } from '@tricigo/ui/Screen';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@tricigo/ui/Text';
import { Card } from '@tricigo/ui/Card';
import { ScreenHeader } from '@tricigo/ui/ScreenHeader';
import { ArticleBody } from '@tricigo/ui/ArticleBody';
import { BottomSheet } from '@tricigo/ui/BottomSheet';
import { useTranslation } from '@tricigo/i18n';
import { blogService } from '@tricigo/api';
import type { BlogPost } from '@tricigo/api';
import { colors } from '@tricigo/theme';
import { appendNewById, logger, formatTimestamp } from '@tricigo/utils';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import { EmptyState } from '@tricigo/ui/EmptyState';
import { SkeletonListItem } from '@tricigo/ui/Skeleton';
import { ScrollView } from 'react-native';

const PAGE_SIZE = 10;

export default function BlogScreen() {
  const insets = useSafeAreaInsets();
  const { t, i18n } = useTranslation('common');
  const isEnglish = i18n.language?.startsWith('en');

  const [posts, setPosts] = useState<BlogPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [nextPage, setNextPage] = useState<number | null>(null);
  const [failedPage, setFailedPage] = useState<number | null>(null);
  const [selectedPost, setSelectedPost] = useState<BlogPost | null>(null);
  const activeRead = useRef<{ page: number } | null>(null);

  // Refresh from the top without trimming a list the rider already paged through.
  const loadedPages = Math.max(1, Math.ceil(posts.length / PAGE_SIZE));
  const fetchPosts = useCallback(async (page: number) => {
    // A refresh supersedes a pending append. Repeated end events share one read.
    if (activeRead.current && (page !== 0 || activeRead.current.page === 0)) return;
    const request = { page };
    activeRead.current = request;
    setLoading(true);
    setFailedPage(null);
    try {
      const limit = page === 0 ? loadedPages * PAGE_SIZE : PAGE_SIZE;
      const data = await blogService.getPublishedPosts(page, limit);
      if (activeRead.current !== request) return;
      setPosts(prev => page === 0 ? data : appendNewById(prev, data));
      // Only a refresh replaces all loaded pages. An append omits the open post.
      if (page === 0) {
        setSelectedPost(current => current && (data.find(post => post.id === current.id) ?? null));
      }
      setNextPage(data.length === limit ? page + limit / PAGE_SIZE : null);
    } catch (err) {
      if (activeRead.current !== request) return;
      logger.warn('[Blog] Failed to load:', { error: String(err) });
      setFailedPage(page);
    } finally {
      if (activeRead.current === request) {
        activeRead.current = null;
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [loadedPages]);

  useEffect(() => () => { activeRead.current = null; }, []);
  const reload = useCallback(() => { void fetchPosts(0); }, [fetchPosts]);
  useRefreshOnFocus(reload);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    reload();
  }, [reload]);

  const onEndReached = useCallback(() => {
    if (nextPage !== null && failedPage === null && !loading) void fetchPosts(nextPage);
  }, [nextPage, failedPage, loading, fetchPosts]);

  const readError = failedPage !== null ? (
    <EmptyState
      compact
      icon="cloud-offline-outline"
      title={t('load_error')}
      action={{ label: t('retry'), onPress: () => { void fetchPosts(failedPage); } }}
    />
  ) : null;

  // Posts can be partially translated. Portuguese prefers Spanish, as before.
  const localized = (es: string, en: string) => {
    const preferred = isEnglish ? en : es;
    const fallback = isEnglish ? es : en;
    return preferred?.trim() ? preferred : fallback?.trim() ? fallback : '';
  };
  const getTitle = (post: BlogPost) => localized(post.title_es, post.title_en);
  const getExcerpt = (post: BlogPost) => localized(post.excerpt_es, post.excerpt_en);
  const getBody = (post: BlogPost) => localized(post.body_es, post.body_en);

  const renderPost = ({ item }: { item: BlogPost }) => (
    <Pressable accessibilityRole="button" onPress={() => setSelectedPost(item)}>
      {/* The row owns focus. Keep the article text available to its accessible name. */}
      <Card
        accessible={false}
        focusable={false}
        accessibilityRole={undefined}
        variant="outlined"
        padding="md"
        className="mb-3"
      >
        <Text variant="body" className="font-semibold mb-1">
          {getTitle(item)}
        </Text>
        {/* React Native gives an empty Text the height of a line. */}
        {getExcerpt(item) ? (
          <Text variant="bodySmall" color="secondary" numberOfLines={3}>
            {getExcerpt(item)}
          </Text>
        ) : null}
        {item.published_at && (
          <Text variant="caption" color="tertiary" className="mt-2">
            {formatTimestamp(item.published_at, 'absolute')}
          </Text>
        )}
      </Card>
    </Pressable>
  );

  return (
    <Screen bg="cuban" padded edges={SCREEN_EDGES_NO_BOTTOM}>
      <View className="pt-4 flex-1">
        <ScreenHeader
          title={t('profile.blog_title', { defaultValue: 'Blog TriciGo' })}
          onBack={() => router.back()}
        />

        <FlatList
          contentContainerStyle={{ paddingBottom: insets.bottom }}
          data={posts}
          keyExtractor={(item) => item.id}
          renderItem={renderPost}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.brand.orange} />
          }
          onEndReached={onEndReached}
          onEndReachedThreshold={0.3}
          ListHeaderComponent={failedPage === 0 ? readError : null}
          ListFooterComponent={failedPage !== 0 ? readError : null}
          ListEmptyComponent={
            loading ? (
              <View>
                <SkeletonListItem />
                <SkeletonListItem />
                <SkeletonListItem />
              </View>
            ) : failedPage === null ? (
              <EmptyState
                icon="newspaper-outline"
                title={t('profile.no_blog_posts', { defaultValue: 'No hay publicaciones aún' })}
                description={t('profile.no_blog_posts_desc', { defaultValue: 'Las publicaciones del blog aparecerán aquí.' })}
              />
            ) : null
          }
        />
      </View>

      {/* Post detail bottom sheet */}
      <BottomSheet
        visible={!!selectedPost}
        onClose={() => setSelectedPost(null)}
      >
        {selectedPost && (
          <ScrollView className="pb-6" style={{ maxHeight: 500 }}>
            <Text variant="h3" accessibilityRole="header" className="mb-2">
              {getTitle(selectedPost)}
            </Text>
            {selectedPost.published_at && (
              <Text variant="caption" color="tertiary" className="mb-4">
                {formatTimestamp(selectedPost.published_at, 'absolute')}
              </Text>
            )}
            <ArticleBody
              body={getBody(selectedPost)}
              onAppRoute={(path) => { setSelectedPost(null); router.push(path as never); }}
            />
          </ScrollView>
        )}
      </BottomSheet>
    </Screen>
  );
}
