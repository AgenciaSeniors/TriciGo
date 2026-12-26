import React, { useEffect, useState, useCallback, useRef } from 'react';
import { View, FlatList, RefreshControl, Pressable, Alert } from 'react-native';
import { usePageScheme } from '@/hooks/usePageScheme';
import { router } from 'expo-router';
import Toast from 'react-native-toast-message';
import { Ionicons } from '@expo/vector-icons';
import { Screen, SCREEN_EDGES_NO_BOTTOM } from '@tricigo/ui/Screen';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@tricigo/ui/Text';
import { ScreenHeader } from '@tricigo/ui/ScreenHeader';
import { useTranslation } from '@tricigo/i18n';
import { reviewService } from '@tricigo/api/services/review';
import { useAuthStore } from '@/stores/auth.store';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import { cubanLight, cubanDark, colors, SCREEN_GUTTER, SCREEN_HEADER_TOP } from '@tricigo/theme';
import { formatRating, cubaTimeZone, readErrorKey } from '@tricigo/utils';
import { EmptyState } from '@tricigo/ui/EmptyState';
import { ErrorState } from '@tricigo/ui/ErrorState';
import type { Review, ReviewTagSummaryItem } from '@tricigo/types';
import { ReviewTagsBreakdown } from '@/components/profile/ReviewTagsBreakdown';
import { reviewTagLabel } from '@/utils/reviewTagLabel';

const PAGE_SIZE = 20;

interface Summary {
  average_rating: number;
  total_reviews: number;
  rating_distribution: Record<number, number>;
  top_tags?: ReviewTagSummaryItem[];
}

function StarRow({ rating, palette }: { rating: number; palette: typeof cubanLight | typeof cubanDark }) {
  return (
    <View className="flex-row">
      {[1, 2, 3, 4, 5].map((star) => (
        <Text
          key={star}
          variant="body"
          style={{ color: star <= rating ? '#FBBF24' : palette.ink.subtle }}
        >
          ★
        </Text>
      ))}
    </View>
  );
}

export default function DriverReviewsScreen() {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation('driver');
  const userId = useAuthStore((s) => s.user?.id);

  // Cuban palette
  const colorScheme = usePageScheme();
  const isDark = colorScheme === 'dark';
  const palette = isDark ? cubanDark : cubanLight;
  const CARD_SHADOW = {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: isDark ? 0.4 : 0.06,
    shadowRadius: 8,
    elevation: 2,
  };

  const [reviews, setReviews] = useState<Review[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // TG-390: why the next page did not come. The comments already here stay.
  const [moreError, setMoreError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  // TG-217 (R3): a manual retry from the error screen is pending. The error
  // stays on screen, so the retry button shows the progress and ignores a
  // second tap until this read answers.
  const [retrying, setRetrying] = useState(false);
  const retryingRef = useRef(false);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [summary, setSummary] = useState<Summary | null>(null);

  // TG-217/TG-218: every replacement read (mount, focus, foreground, pull and
  // retry) takes a new generation. Only the newest generation writes the list,
  // the summary, the error and the loading flags, so a late answer from an
  // older read (rows, a 503 or a summary) never replaces a newer one, and a
  // current success clears an older error. A page append is tied to the
  // generation that was current when it started.
  const generationRef = useRef(0);
  useEffect(() => () => { generationRef.current += 1; }, []);

  // TG-217 (R2): true while a replacement read of the first page is pending.
  // A page append started in that window would use the cursor of the list
  // being replaced, so it waits for the reload. appendingRef keeps two
  // onEndReached calls from reading the same page.
  const reloadingRef = useRef(false);
  const appendingRef = useRef(false);

  const refresh = useCallback(async () => {
    if (!userId) return;
    const generation = ++generationRef.current;
    reloadingRef.current = true;
    // An append from an older list is dropped by the generation check.
    appendingRef.current = false;
    // The list and the summary are shown together or list first (R1, R4): a
    // slow summary never holds back comments already received, and a summary
    // that answers first waits for its list, so its totals never sit next to
    // the comments of an older read.
    let listShown = false;
    let heldSummary: Summary | null | undefined;
    const endRetry = () => {
      retryingRef.current = false;
      setRetrying(false);
    };
    const listRead = reviewService.getReviewsForUser(userId, 0, PAGE_SIZE).then(
      (rows) => {
        if (generation !== generationRef.current) return;
        reloadingRef.current = false;
        listShown = true;
        setReviews(rows);
        setHasMore(rows.length === PAGE_SIZE);
        setPage(0);
        setError(null);
        setMoreError(null);
        // Totals that belong to an older read are hidden until this read's
        // summary answers.
        setSummary(heldSummary ?? null);
        setLoading(false);
        setRefreshing(false);
        endRetry();
      },
      (err) => {
        if (generation !== generationRef.current) return;
        reloadingRef.current = false;
        setError(readErrorKey(err, 'driver/reviews'));
        setLoading(false);
        setRefreshing(false);
        endRetry();
      },
    );
    const summaryRead = reviewService.getReviewSummary(userId).then(
      (totals) => {
        if (generation !== generationRef.current) return;
        if (listShown) setSummary(totals);
        else heldSummary = totals;
      },
      () => {
        if (generation !== generationRef.current) return;
        // A failed current summary hides the header instead of showing an
        // older total next to newer comments.
        if (listShown) setSummary(null);
        else heldSummary = null;
      },
    );
    await Promise.all([listRead, summaryRead]);
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    refresh();
  }, [userId, refresh]);

  // Stale-on-mount: refetch the rating summary + first page on focus / foreground
  // (a new rider review should reflect without a restart; rating drives matching).
  useRefreshOnFocus(refresh);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    refresh();
  }, [refresh]);

  const onRetry = useCallback(() => {
    if (retryingRef.current) return;
    retryingRef.current = true;
    setRetrying(true);
    setLoading(true);
    refresh();
  }, [refresh]);

  const loadMore = useCallback(async () => {
    if (!hasMore || loading || !userId) return;
    if (reloadingRef.current || appendingRef.current) return;
    appendingRef.current = true;
    const generation = generationRef.current;
    const nextPage = page + 1;
    setMoreError(null);
    try {
      const data = await reviewService.getReviewsForUser(userId, nextPage, PAGE_SIZE);
      if (generation !== generationRef.current) return;
      setReviews((prev) => {
        const seen = new Set(prev.map((r) => r.id));
        return [...prev, ...data.filter((r) => !seen.has(r.id))];
      });
      setHasMore(data.length === PAGE_SIZE);
      setPage(nextPage);
    } catch (err) {
      if (generation !== generationRef.current) return;
      setMoreError(readErrorKey(err, 'driver/reviews_more'));
    } finally {
      if (generation === generationRef.current) appendingRef.current = false;
    }
  }, [hasMore, loading, page, userId]);

  // After a failure the driver asks again, not the scroll: it would repeat the read on its own.
  const onEndReached = useCallback(() => { if (!moreError) void loadMore(); }, [moreError, loadMore]);

  const handleReportReview = (review: Review) => {
    Alert.alert(
      t('review.report_title', { defaultValue: '¿Reportar esta reseña?' }),
      t('review.report_body', { defaultValue: 'La reseña seguirá visible mientras nuestro equipo la revisa.' }),
      [
        { text: t('cancel', { defaultValue: 'Cancelar' }), style: 'cancel' },
        {
          text: t('review.report', { defaultValue: 'Reportar' }),
          style: 'destructive',
          onPress: async () => {
            try {
              await reviewService.reportReview(review.id, 'Reseña reportada como abusiva');
              Toast.show({ type: 'success', text1: t('review.reported_ok', { defaultValue: 'Reseña reportada' }) });
            } catch {
              Toast.show({ type: 'error', text1: t('errors.generic', { defaultValue: 'Ocurrió un error. Inténtalo de nuevo.' }) });
            }
          },
        },
      ],
    );
  };

  const renderReview = ({ item }: { item: Review }) => (
    <View style={{ backgroundColor: palette.bg.elev1, borderRadius: 14, padding: 14, marginBottom: 8, ...CARD_SHADOW }}>
      <View className="flex-row items-center justify-between mb-1">
        <StarRow rating={item.rating} palette={palette} />
        <View className="flex-row items-center" style={{ gap: 8 }}>
          <Text style={{ fontSize: 11, color: palette.ink.subtle }}>
            {new Date(item.created_at).toLocaleDateString('es-CU', {
              day: 'numeric',
              month: 'short',
              year: 'numeric',
              timeZone: cubaTimeZone(item.created_at),
            })}
          </Text>
          <Pressable
            onPress={() => handleReportReview(item)}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={t('review.report', { defaultValue: 'Reportar' })}
          >
            <Ionicons name="flag-outline" size={16} color={palette.ink.subtle} />
          </Pressable>
        </View>
      </View>
      {item.comment && (
        <Text style={{ fontSize: 13, color: palette.ink.primary, marginTop: 4, lineHeight: 18 }}>
          "{item.comment}"
        </Text>
      )}
      {item.tags && item.tags.length > 0 && (
        <View className="flex-row flex-wrap gap-1 mt-2">
          {item.tags.map((tag) => (
            <View key={tag} style={{ backgroundColor: palette.bg.elev2, borderRadius: 9999, paddingHorizontal: 8, paddingVertical: 2 }}>
              <Text style={{ fontSize: 10, color: palette.ink.secondary, fontWeight: '600' }}>
                {reviewTagLabel(t, tag)}
              </Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );

  // TG-329: a failed first read keeps the screen and its header, so Back stays.
  if (error) {
    return (
      <Screen bg="cuban" statusBarStyle={isDark ? 'light-content' : 'dark-content'} edges={SCREEN_EDGES_NO_BOTTOM} padded={false}>
        <View style={{ flex: 1, backgroundColor: palette.bg.paper, paddingHorizontal: SCREEN_GUTTER, paddingTop: SCREEN_HEADER_TOP }}>
          <ScreenHeader
            title={t('reviews.title', { defaultValue: 'Mis reseñas' })}
            onBack={() => router.back()}
          />
          <ErrorState
            title={t('common.error', { defaultValue: 'Error' })}
            description={t(error)}
            onRetry={onRetry}
            retrying={retrying}
          />
        </View>
      </Screen>
    );
  }

  return (
    <Screen bg="cuban" statusBarStyle={isDark ? 'light-content' : 'dark-content'} edges={SCREEN_EDGES_NO_BOTTOM} padded={false}>
      {/* TG-104: the cream page runs to the edges and carries the 20 pt gutter. */}
      <View style={{ flex: 1, backgroundColor: palette.bg.paper, paddingHorizontal: SCREEN_GUTTER, paddingTop: SCREEN_HEADER_TOP }}>
        <ScreenHeader
          title={t('reviews.title', { defaultValue: 'Mis reseñas' })}
          onBack={() => router.back()}
        />

        {/* Summary header */}
        {summary && (
          <View style={{ backgroundColor: palette.bg.elev1, borderRadius: 16, padding: 18, marginTop: 8, marginBottom: 16, ...CARD_SHADOW }}>
            <View className="flex-row items-center justify-between">
              <View className="items-center">
                <Text style={{ fontFamily: 'Inter_800ExtraBold', fontSize: 36, color: palette.ink.primary, fontVariant: ['tabular-nums'] }}>
                  {formatRating(summary.average_rating)}
                </Text>
                <StarRow rating={Math.round(summary.average_rating)} palette={palette} />
                <Text style={{ fontSize: 11, color: palette.ink.subtle, marginTop: 4 }}>
                  {t('reviews.total_count', { defaultValue: '{{count}} reseñas', count: summary.total_reviews })}
                </Text>
              </View>

              {/* Distribution bars */}
              <View className="flex-1 ml-6">
                {[5, 4, 3, 2, 1].map((star) => {
                  const count = summary.rating_distribution[star] ?? 0;
                  const pct = summary.total_reviews > 0 ? (count / summary.total_reviews) * 100 : 0;
                  return (
                    <View key={star} className="flex-row items-center mb-1">
                      <Text style={{ width: 12, color: palette.ink.subtle, fontSize: 11 }}>{star}</Text>
                      <View style={{ flex: 1, height: 8, borderRadius: 4, marginHorizontal: 8, overflow: 'hidden', backgroundColor: palette.line }}>
                        <View
                          style={{
                            height: '100%',
                            borderRadius: 4,
                            width: `${pct}%`,
                            backgroundColor: star >= 4 ? '#22C55E' : star === 3 ? '#F59E0B' : '#EF4444',
                          }}
                        />
                      </View>
                      <Text style={{ width: 24, textAlign: 'right', color: palette.ink.subtle, fontSize: 11, fontVariant: ['tabular-nums'] }}>
                        {count}
                      </Text>
                    </View>
                  );
                })}
              </View>
            </View>
          </View>
        )}

        {/* N4: Tag breakdown */}
        <ReviewTagsBreakdown topTags={summary?.top_tags} />

        {/* Reviews list */}
        <FlatList
          contentContainerStyle={{ paddingBottom: insets.bottom }}
          data={reviews}
          keyExtractor={(item) => item.id}
          renderItem={renderReview}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.brand.orange} />
          }
          onEndReached={onEndReached}
          onEndReachedThreshold={0.3}
          ListFooterComponent={
            moreError ? (
              <EmptyState
                compact
                icon="cloud-offline-outline"
                title={t(moreError)}
                action={{ label: t('common.retry', { defaultValue: 'Reintentar' }), onPress: () => { void loadMore(); } }}
              />
            ) : null
          }
          ListEmptyComponent={
            !loading ? (
              <View className="items-center py-12">
                <Text style={{ color: palette.ink.subtle }}>
                  {t('reviews.no_reviews', { defaultValue: 'Aún no tienes reseñas' })}
                </Text>
              </View>
            ) : null
          }
        />
      </View>
    </Screen>
  );
}
