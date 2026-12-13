// ============================================================
// TriciGo — DriverProfileScreen
// Full driver profile: photo, rating, stats, vehicle, reviews.
// ============================================================

import React, { useEffect, useMemo, useState, useCallback } from 'react';
import {
  View,
  Image,
  ScrollView,
  Pressable,
  StyleSheet,
  Linking,
  ActivityIndicator,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Text } from '@tricigo/ui/Text';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from '@tricigo/i18n';
import { getInitials, logger, triggerHaptic } from '@tricigo/utils';
import { reviewService, rideService, pastDriverProfileService, type PastDriverProfile } from '@tricigo/api';
import { useFeatureFlag } from '@tricigo/api/hooks/useFeatureFlag';
import { useAuthStore } from '@/stores/auth.store';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import { colors } from '@tricigo/theme';
import { useRideStore } from '@/stores/ride.store';
import { useTokens, type Tokens } from '@/hooks/useTokens';
import type { ReviewSummary, ReviewWithReviewer, ReviewTagSentiment, RideWithDriver } from '@tricigo/types';

interface DriverProfileScreenProps {
  driverUserId: string;
  rideId?: string;
}

export function DriverProfileScreen({ driverUserId, rideId }: DriverProfileScreenProps) {
  const { t } = useTranslation('rider');
  const router = useRouter();
  const rideWithDriver = useRideStore((s) => s.rideWithDriver);
  const activeRide = useRideStore((s) => s.activeRide);
  const userId = useAuthStore((s) => s.user?.id);
  const disputesEnabled = useFeatureFlag('formal_disputes_enabled');
  const sourceRideId = rideId ?? (rideWithDriver?.driver_user_id === driverUserId ? rideWithDriver.id : undefined);
  const [profileRide, setProfileRide] = useState<RideWithDriver | null>(null);
  const [pastProfile, setPastProfile] = useState<{ rideId: string; data: PastDriverProfile } | null>(null);
  const [profileError, setProfileError] = useState(false);
  const [reload, setReload] = useState(0);
  const refreshProfile = useCallback(() => setReload((value) => value + 1), []);
  useRefreshOnFocus(refreshProfile);
  // Theme-aware styles — refactored from a static StyleSheet.create
  // because the previous version hardcoded #FFFFFF, #1F2937, etc.,
  // which made every text invisible on a dark background. Now the
  // sheet recomputes when the resolved theme switches.
  const tokens = useTokens();
  const styles = useMemo(() => makeStyles(tokens), [tokens]);

  const [loading, setLoading] = useState(true);
  const [summary, setSummary] = useState<ReviewSummary | null>(null);
  const [reviews, setReviews] = useState<ReviewWithReviewer[]>([]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setSummary(null);
    setReviews([]);
    setProfileRide(null);
    setPastProfile(null);
    setProfileError(false);
    // Read the selected ride again. A store entry is only a pointer, never profile data.
    // Legacy links without rideId can still resolve this driver's ride from the rider's history.
    const readRide = async () => {
      if (!userId) return;
      const candidates = sourceRideId
        ? [{ id: sourceRideId }]
        : [await rideService.getActiveRide(userId), ...await rideService.getRideHistory(userId)]
          .filter((ride): ride is NonNullable<typeof ride> => !!ride?.driver_id);
      for (const candidate of candidates) {
        if (cancelled) return;
        const data = await rideService.getRideWithDriver(candidate.id);
        if (data?.customer_id === userId && data.driver_user_id === driverUserId) {
          if (!cancelled) setProfileRide(data);
          // Keep the active/recent read intact. Older rides get only the newly authorized fields.
          const outsideWindow = new Date(data.created_at).getTime() <= Date.now() - 86_400_000;
          if (data.driver_id && (outsideWindow || data.driver_total_rides == null)) {
            const past = await pastDriverProfileService.getProfile(data.driver_id);
            if (!cancelled && past) setPastProfile({ rideId: data.id, data: past });
          }
          return;
        }
      }
    };
    readRide().catch((err) => {
      logger.warn('Failed to read profile ride', { error: String(err) });
      if (!cancelled) setProfileError(true);
    });
    (async () => {
      try {
        const result = await reviewService.getDriverPublicProfile(driverUserId);
        if (cancelled) return;
        setSummary(result.summary);
        setReviews(result.recentReviews);
      } catch (err) {
        logger.error('Failed to load driver profile', { error: String(err) });
        if (!cancelled) setProfileError(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [driverUserId, sourceRideId, userId, reload]);

  const data = profileRide?.driver_user_id === driverUserId && profileRide.customer_id === userId
    && (!sourceRideId || profileRide.id === sourceRideId) ? profileRide : null;
  const activeStatuses = ['accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination'];
  const canContact = !!data && activeStatuses.includes(data.status)
    && activeRide?.id === data.id && activeRide.driver_id === data.driver_id && activeStatuses.includes(activeRide.status);
  const phone = canContact ? data?.driver_phone : null;

  const handleCall = useCallback(() => {
    if (!phone) return;
    triggerHaptic('light');
    Linking.openURL(`tel:${phone}`);
  }, [phone]);

  const handleChat = useCallback(() => {
    if (!canContact || !data) return;
    triggerHaptic('light');
    router.push(`/chat/${data.id}`);
  }, [canContact, data, router]);

  const handleReport = useCallback(() => {
    if (!data) return;
    triggerHaptic('warning');
    if (disputesEnabled) router.push(`/ride/dispute/${data.id}`);
    else router.push({ pathname: '/profile/help', params: { newTicket: 'ride_issue', rideId: data.id } });
  }, [data, disputesEnabled, router]);

  const past = data && pastProfile?.rideId === data.id ? pastProfile.data : null;
  const driverName = past?.driver_display_name ?? data?.driver_name ?? '';
  const avatarUrl = data?.driver_avatar_url;
  const rating = summary && summary.total_reviews > 0 ? summary.average_rating : data?.driver_rating;
  const totalRides = past?.total_rides_completed ?? data?.driver_total_rides;
  const vehicleMake = past ? past.vehicle_make : data?.vehicle_make;
  const vehicleModel = past ? past.vehicle_model : data?.vehicle_model;
  const vehicleColor = past ? past.vehicle_color : data?.vehicle_color;
  const vehicleYear = past ? null : data?.vehicle_year;
  const vehiclePhotoUrl = past ? null : data?.vehicle_photo_url;
  const initials = getInitials(driverName);

  return (
    <View style={styles.container}>
      {/* Header with back button */}
      <View style={styles.header}>
        <Pressable
          onPress={() => router.back()}
          style={styles.backButton}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel={t('common.back', { defaultValue: 'Volver', ns: 'rider' })}
        >
          <Ionicons name="arrow-back" size={24} color={tokens.ink.primary} />
        </Pressable>
        <Text style={styles.headerTitle}>
          {t('ride.driver_profile_title', { defaultValue: 'Perfil del conductor' })}
        </Text>
        <View style={{ width: 40 }} />
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        <View style={styles.avatarSection}>
          {avatarUrl ? (
            <Image source={{ uri: avatarUrl }} style={styles.avatar} />
          ) : (
            <View style={[styles.avatar, styles.avatarPlaceholder]}>
              {/* Decorative initials in a fixed-size circle — lock font
                  scaling so max accessibility text size can't clip them. */}
              <Text style={styles.initialsText} allowFontScaling={false}>{initials}</Text>
            </View>
          )}
          {!!driverName && <Text style={styles.driverName}>{driverName}</Text>}
          {profileError && (
            <Pressable onPress={refreshProfile} accessibilityRole="button" accessibilityLabel={t('common:retry')}>
              <Text>{t('common:load_error')} {t('common:retry')}</Text>
            </Pressable>
          )}
          {loading && !summary ? (
            /* Subtle skeleton instead of "0.0 ★" which reads as failed. */
            <View style={[styles.ratingRow, { opacity: 0.5 }]}>
              <View style={{ width: 80, height: 18, borderRadius: 4, backgroundColor: '#E5E7EB' }} />
            </View>
          ) : rating != null ? (
            <View style={styles.ratingRow}>
              <Ionicons name="star" size={18} color="#F59E0B" />
              <Text style={styles.ratingText}>{rating.toFixed(1)}</Text>
              {/* UX: a rating number without a sample size hides the real
                   trust signal — 4.9 (1,200 reviews) is very different from
                   4.9 (3 reviews). Show the count when we have it. */}
              {summary && summary.total_reviews > 0 && (
                <Text style={styles.reviewCountText}>
                  {t('ride.driver_profile_review_count', {
                    count: summary.total_reviews,
                  })}
                </Text>
              )}
            </View>
          ) : null}
        </View>

        {/* Stats row */}
        {totalRides != null && (
          <View style={styles.statsRow}>
            <View style={styles.statItem}>
              <Text style={styles.statValue}>{totalRides}</Text>
              <Text style={styles.statLabel}>{t('ride.driver_profile_trips', { count: totalRides })}</Text>
            </View>
          </View>
        )}

        {/* Vehicle section */}
        {(vehicleMake || vehicleModel) && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>
              {t('ride.driver_profile_vehicle', { defaultValue: 'Vehículo' })}
            </Text>
            <View style={styles.vehicleCard}>
              {vehiclePhotoUrl ? (
                <Image source={{ uri: vehiclePhotoUrl }} style={styles.vehiclePhoto} />
              ) : (
                <View style={[styles.vehiclePhoto, styles.vehiclePhotoPlaceholder]}>
                  <Ionicons name="car-outline" size={32} color="#9CA3AF" />
                </View>
              )}
              <View style={styles.vehicleInfo}>
                <Text style={styles.vehicleTitle}>
                  {[vehicleMake, vehicleModel, vehicleYear].filter(Boolean).join(' ')}
                </Text>
                {vehicleColor && (
                  <Text style={styles.vehicleSubtitle}>{vehicleColor}</Text>
                )}
              </View>
            </View>
          </View>
        )}

        {/* Contact buttons */}
        {canContact && <View style={styles.contactRow}>
          <Pressable
            onPress={handleCall}
            disabled={!phone}
            style={[styles.contactButton, !phone && { opacity: 0.4 }]}
            accessibilityRole="button"
            accessibilityLabel={t('ride.call_driver')}
          >
            <Ionicons name="call-outline" size={20} color="#0EA5E9" />
            <Text style={styles.contactButtonText}>
              {t('ride.call_driver')}
            </Text>
          </Pressable>
          <Pressable
            style={styles.contactButton}
            onPress={handleChat}
            accessibilityRole="button"
            accessibilityLabel={t('ride.driver_profile_chat')}
          >
            <Ionicons name="chatbubble-outline" size={20} color="#0EA5E9" />
            <Text style={styles.contactButtonText}>
              {t('ride.driver_profile_chat')}
            </Text>
          </Pressable>
        </View>}

        {/* Reports use the same feature flag as the ride detail and direct-link screen. */}
        {data?.id && (
          <Pressable
            style={styles.reportButton}
            onPress={handleReport}
            accessibilityRole="button"
            accessibilityLabel={t('ride.report_driver_a11y', { defaultValue: 'Reportar un problema con el conductor' })}
          >
            <Ionicons name="flag-outline" size={16} color="#9CA3AF" />
            <Text style={styles.reportButtonText}>
              {t('ride.report_driver', { defaultValue: 'Reportar un problema' })}
            </Text>
          </Pressable>
        )}

        {/* Reviews section */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>
            {t('ride.driver_profile_reviews', { defaultValue: 'Últimas reseñas' })}
          </Text>

          {loading ? (
            <ActivityIndicator style={{ marginTop: 16 }} color="#0EA5E9" />
          ) : reviews.length === 0 ? (
            <Text style={styles.noReviews}>
              {t('ride.driver_profile_no_reviews', { defaultValue: 'Sin reseñas aún' })}
            </Text>
          ) : (
            reviews.map((review) => (
              <ReviewCard key={review.id} review={review} />
            ))
          )}
        </View>
      </ScrollView>
    </View>
  );
}

// ── Review card sub-component ──────────────────────────────

function ReviewCard({ review }: { review: ReviewWithReviewer }) {
  const { t } = useTranslation('rider');
  // Sub-component computes its own theme-aware styles. Same pattern as
  // the parent — useTokens() + useMemo so the styles refresh when the
  // user toggles dark mode.
  const tokens = useTokens();
  const styles = useMemo(() => makeStyles(tokens), [tokens]);
  const stars = Array.from({ length: 5 }, (_, i) => (
    <Ionicons
      key={i}
      name={i < review.rating ? 'star' : 'star-outline'}
      size={14}
      color={i < review.rating ? '#F59E0B' : '#D1D5DB'}
    />
  ));

  const relativeDate = getRelativeDate(review.created_at, t);

  return (
    <View style={styles.reviewCard}>
      <View style={styles.reviewHeader}>
        {review.reviewer_avatar_url ? (
          <Image source={{ uri: review.reviewer_avatar_url }} style={styles.reviewerAvatar} />
        ) : (
          <View style={[styles.reviewerAvatar, styles.reviewerAvatarPlaceholder]}>
            <Text style={styles.reviewerInitial}>
              {review.reviewer_first_name?.[0]?.toUpperCase() ?? '?'}
            </Text>
          </View>
        )}
        <View style={styles.reviewerInfo}>
          <Text style={styles.reviewerName}>{review.reviewer_first_name}</Text>
          <View style={styles.starsRow}>{stars}</View>
        </View>
        <Text style={styles.reviewDate}>{relativeDate}</Text>
      </View>

      {review.comment && (
        <Text style={styles.reviewComment} numberOfLines={3}>
          {review.comment}
        </Text>
      )}

      {review.review_tags && review.review_tags.length > 0 && (
        <View style={styles.tagsRow}>
          {review.review_tags.map((tag) => (
            <View
              key={tag.key}
              style={[
                styles.tagChip,
                tag.sentiment === 'positive' ? styles.tagPositive : styles.tagNegative,
              ]}
            >
              <Text
                style={[
                  styles.tagText,
                  tag.sentiment === 'positive' ? styles.tagTextPositive : styles.tagTextNegative,
                ]}
              >
                {tag.label_es || tag.label_en}
              </Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

// ── Helpers ─────────────────────────────────────────────────

// UX: dates were hardcoded in Spanish; for the English / Portuguese
// clients this rendered a jarring mix of languages. Thread t() through
// so the labels follow the user's selected locale. Defaults keep the
// previous Spanish copy so nothing regresses on existing setups.
function getRelativeDate(iso: string, t: (key: string, opts?: any) => string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const days = Math.floor(diff / 86_400_000);
  if (days === 0) return t('common.today', { defaultValue: 'Hoy' });
  if (days === 1) return t('common.yesterday', { defaultValue: 'Ayer' });
  if (days < 7) return t('common.days_ago', { count: days });
  const weeks = Math.floor(days / 7);
  if (weeks < 5) return t('common.weeks_ago', { count: weeks });
  const months = Math.floor(days / 30);
  return t('common.months_ago', { count: months });
}

// ── Styles ──────────────────────────────────────────────────
// Theme-aware factory. Receives the resolved Cuban Modern palette
// from useTokens() and produces a StyleSheet with proper light/dark
// values. Recomputed via useMemo when scheme switches — see the hook
// call inside the component.

function makeStyles(tokens: Tokens) {
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: tokens.bg.paper,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingTop: 56,
      paddingBottom: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: tokens.line,
    },
    backButton: {
      width: 44,
      height: 44,
      justifyContent: 'center',
      alignItems: 'center',
    },
    headerTitle: {
      fontSize: 17,
      fontWeight: '600',
      color: tokens.ink.primary,
    },
    scrollContent: {
      paddingBottom: 40,
    },

    // Avatar
    avatarSection: {
      alignItems: 'center',
      paddingTop: 24,
      paddingBottom: 16,
    },
    avatar: {
      width: 120,
      height: 120,
      borderRadius: 60,
    },
    avatarPlaceholder: {
      backgroundColor: tokens.accent.orangeGlow,
      justifyContent: 'center',
      alignItems: 'center',
    },
    initialsText: {
      fontSize: 40,
      fontWeight: '700',
      color: tokens.accent.orange,
    },
    driverName: {
      marginTop: 12,
      fontSize: 22,
      fontWeight: '700',
      color: tokens.ink.primary,
    },
    ratingRow: {
      flexDirection: 'row',
      alignItems: 'center',
      marginTop: 4,
      gap: 4,
    },
    ratingText: {
      fontSize: 16,
      fontWeight: '600',
      color: tokens.ink.primary,
    },
    reviewCountText: {
      fontSize: 13,
      color: tokens.ink.secondary,
      marginLeft: 2,
    },

    // Stats
    statsRow: {
      flexDirection: 'row',
      justifyContent: 'center',
      alignItems: 'center',
      marginHorizontal: 32,
      marginTop: 8,
      marginBottom: 20,
      paddingVertical: 16,
      backgroundColor: tokens.bg.elev2,
      borderRadius: 12,
    },
    statItem: {
      flex: 1,
      alignItems: 'center',
      gap: 4,
    },
    statValue: {
      fontSize: 18,
      fontWeight: '700',
      color: tokens.ink.primary,
    },
    statLabel: {
      fontSize: 12,
      fontWeight: '400',
      color: tokens.ink.secondary,
    },
    statDivider: {
      width: 1,
      height: 32,
      backgroundColor: tokens.line,
    },

    // Vehicle
    section: {
      paddingHorizontal: 20,
      marginTop: 8,
    },
    sectionTitle: {
      fontSize: 16,
      fontWeight: '700',
      color: tokens.ink.primary,
      marginBottom: 12,
    },
    vehicleCard: {
      flexDirection: 'row',
      backgroundColor: tokens.bg.elev1,
      borderRadius: 12,
      padding: 12,
      gap: 12,
      borderWidth: 1,
      borderColor: tokens.line,
    },
    vehiclePhoto: {
      width: 80,
      height: 60,
      borderRadius: 8,
    },
    vehiclePhotoPlaceholder: {
      backgroundColor: tokens.bg.elev2,
      justifyContent: 'center',
      alignItems: 'center',
    },
    vehicleInfo: {
      flex: 1,
      justifyContent: 'center',
    },
    vehicleTitle: {
      fontSize: 15,
      fontWeight: '600',
      color: tokens.ink.primary,
    },
    vehicleSubtitle: {
      fontSize: 13,
      color: tokens.ink.secondary,
      marginTop: 2,
    },
    vehiclePlate: {
      fontSize: 13,
      fontWeight: '600',
      color: tokens.ink.primary,
      marginTop: 4,
      letterSpacing: 1,
    },

    // Contact
    contactRow: {
      flexDirection: 'row',
      gap: 12,
      paddingHorizontal: 20,
      marginTop: 20,
      marginBottom: 8,
    },
    contactButton: {
      flex: 1,
      flexDirection: 'row',
      justifyContent: 'center',
      alignItems: 'center',
      gap: 8,
      paddingVertical: 12,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: tokens.line,
      backgroundColor: tokens.bg.elev1,
      minHeight: 44, // HIG touch target
    },
    contactButtonText: {
      fontSize: 14,
      fontWeight: '600',
      color: tokens.accent.orange,
    },
    reportButton: {
      flexDirection: 'row',
      justifyContent: 'center',
      alignItems: 'center',
      gap: 6,
      paddingVertical: 10,
      marginHorizontal: 20,
      marginTop: 4,
      minHeight: 44,
    },
    reportButtonText: {
      fontSize: 12,
      fontWeight: '500',
      color: tokens.ink.subtle,
    },

    // Reviews
    noReviews: {
      fontSize: 14,
      color: tokens.ink.subtle,
      textAlign: 'center',
      marginTop: 16,
    },
    reviewCard: {
      backgroundColor: tokens.bg.elev1,
      borderRadius: 12,
      padding: 14,
      marginBottom: 10,
      borderWidth: 1,
      borderColor: tokens.line,
    },
    reviewHeader: {
      flexDirection: 'row',
      alignItems: 'center',
    },
    reviewerAvatar: {
      width: 32,
      height: 32,
      borderRadius: 16,
    },
    reviewerAvatarPlaceholder: {
      backgroundColor: tokens.accent.orangeGlow,
      justifyContent: 'center',
      alignItems: 'center',
    },
    reviewerInitial: {
      fontSize: 14,
      fontWeight: '700',
      color: tokens.accent.orange,
    },
    reviewerInfo: {
      flex: 1,
      marginLeft: 10,
    },
    reviewerName: {
      fontSize: 14,
      fontWeight: '600',
      color: tokens.ink.primary,
    },
    starsRow: {
      flexDirection: 'row',
      gap: 1,
      marginTop: 2,
    },
    reviewDate: {
      fontSize: 12,
      color: tokens.ink.subtle,
    },
    reviewComment: {
      fontSize: 13,
      color: tokens.ink.secondary,
      lineHeight: 19,
      marginTop: 8,
    },
    tagsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
      marginTop: 8,
    },
    tagChip: {
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 12,
    },
    // Semantic positive/negative — kept as fixed hex pairs because
    // they need consistent meaning across themes (green = good,
    // red = bad). Light + dark variants below preserve the meaning
    // at appropriate contrast.
    tagPositive: {
      backgroundColor: 'rgba(22, 163, 74, 0.15)',
    },
    tagNegative: {
      backgroundColor: 'rgba(220, 38, 38, 0.15)',
    },
    tagText: {
      fontSize: 12,
      fontWeight: '500',
    },
    tagTextPositive: {
      color: '#16A34A',
    },
    tagTextNegative: {
      color: '#DC2626',
    },
  });
}
