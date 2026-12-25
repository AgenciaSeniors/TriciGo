import React, { useState, useEffect } from 'react';
import { View, Pressable, Alert } from 'react-native';
import Toast from 'react-native-toast-message';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { Input } from '@tricigo/ui/Input';
import { Avatar } from '@tricigo/ui/Avatar';
import { Card } from '@tricigo/ui/Card';
import { Ionicons } from '@expo/vector-icons';
import { triggerSelection, trackEvent } from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n';
import { midnightEmber } from '@tricigo/theme';
import { reviewService, sendReviewOrQueue, useFeatureFlag, useKeptReview, blockService } from '@tricigo/api';
import { useDriverStore } from '@/stores/driver.store';
import { noteRatingForStoreReview } from '@/lib/storeReview';

/** A driver is asked for a store rating once the account has this many completed trips. */
const STORE_REVIEW_MIN_TRIPS = 5;

// Fallback tags in case DB fetch fails
const FALLBACK_POSITIVE_TAGS = [
  'respectful', 'good_conversation', 'on_time_pickup', 'pleasant_ride',
];
const FALLBACK_NEGATIVE_TAGS = [
  'rude', 'left_mess', 'late_pickup', 'unsafe_behavior', 'bad_directions',
];

interface RiderRatingSheetProps {
  rideId: string;
  reviewerId: string;
  riderId: string;
  riderName: string;
  riderAvatarUrl: string | null;
  onComplete: () => void;
  onSkip: () => void;
}

export function RiderRatingSheet({
  rideId,
  reviewerId,
  riderId,
  riderName,
  riderAvatarUrl,
  onComplete,
  onSkip,
}: RiderRatingSheetProps) {
  const { t } = useTranslation('driver');
  const [selectedRating, setSelectedRating] = useState<number | null>(null);
  const [comment, setComment] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  // TG-334: rated without a connection. It counts, so the stars are not offered again.
  const kept = useKeptReview(rideId, reviewerId);
  const [positiveTags, setPositiveTags] = useState<string[]>(FALLBACK_POSITIVE_TAGS);
  const [negativeTags, setNegativeTags] = useState<string[]>(FALLBACK_NEGATIVE_TAGS);
  const categorizedRatingsEnabled = useFeatureFlag('categorized_ratings_enabled');

  // Fetch dynamic tag definitions from DB
  useEffect(() => {
    const fetchTags = () => Promise.all([
      reviewService.getTagDefinitions('driver_to_rider', 'positive'),
      reviewService.getTagDefinitions('driver_to_rider', 'negative'),
    ]).then(([pos, neg]) => {
      if (pos.length > 0) setPositiveTags(pos.map((t) => t.key));
      if (neg.length > 0) setNegativeTags(neg.map((t) => t.key));
    });
    fetchTags().catch(() => {
      // Retry once after 2s
      setTimeout(() => fetchTags().catch(() => { /* use fallback tags */ }), 2000);
    });
  }, []);

  // Reset tags when crossing the positive/negative boundary
  useEffect(() => {
    setSelectedTags([]);
  }, [selectedRating && selectedRating >= 4 ? 'positive' : 'negative']);

  const handleSubmit = async () => {
    if (!selectedRating) return;
    setSubmitting(true);
    try {
      const delivery = await sendReviewOrQueue({
        ride_id: rideId,
        reviewer_id: reviewerId,
        reviewee_id: riderId,
        rating: selectedRating as 1 | 2 | 3 | 4 | 5,
        comment: comment.trim() || undefined,
        tags: selectedTags.length > 0 ? selectedTags : undefined,
      });
      setSubmitted(true);
      if (delivery === 'already') {
        Toast.show({ type: 'info', text1: t('offline_banner.review_already', { ns: 'common' }) });
        setTimeout(() => onComplete(), 1200);
        return;
      }
      if (delivery === 'queued') {
        Toast.show({ type: 'info', text1: t('offline_banner.review_queued', { ns: 'common' }), text2: t('offline_banner.queued_note', { ns: 'common' }) });
      }
      trackEvent('rider_rated', { ride_id: rideId, rating: selectedRating });
      setTimeout(() => onComplete(), 1200);

      // A good trip from a driver who already works with the app earns a store rating request,
      // but not right after this rating (TG-114): the prompter keeps it for a calm moment later
      // (off shift, no offer waiting) and checks the limits (4+ stars, 5+ trips, once every 120
      // days). It never throws.
      const profile = useDriverStore.getState().profile;
      void noteRatingForStoreReview({
        rating: selectedRating,
        minRating: 4,
        completedTrips: profile?.total_rides_completed ?? profile?.total_rides,
        minTrips: STORE_REVIEW_MIN_TRIPS,
      });
    } catch (err) {
      console.error('Error submitting rider review:', err);
      Toast.show({ type: 'error', text1: t('errors.review_submit_failed', { ns: 'common' }) });
      setSubmitting(false);
    }
  };

  const handleBlockRider = () => {
    Alert.alert(
      t('block.confirm_title_rider', { defaultValue: '¿Bloquear pasajero?' }),
      t('block.confirm_msg_rider', { defaultValue: 'No volverás a emparejarte con este pasajero en el futuro.' }),
      [
        { text: t('cancel', { defaultValue: 'Cancelar' }), style: 'cancel' },
        {
          text: t('block.block_action', { defaultValue: 'Bloquear' }),
          style: 'destructive',
          onPress: async () => {
            try {
              await blockService.blockUser(riderId);
              Toast.show({ type: 'success', text1: t('block.blocked_ok_rider', { defaultValue: 'Pasajero bloqueado' }) });
            } catch {
              Toast.show({ type: 'error', text1: t('errors.generic', { defaultValue: 'Ocurrió un error. Inténtalo de nuevo.' }) });
            }
          },
        },
      ],
    );
  };

  if (submitted || kept) {
    return (
      <View className="items-center py-8">
        <View className="w-16 h-16 rounded-full bg-success items-center justify-center mb-3">
          <Text variant="h2" color="inverse">✓</Text>
        </View>
        <Text variant="body" color="inverse">
          {submitted
            ? t('ride.review_thanks', { defaultValue: '¡Gracias por tu calificación!' })
            : t('offline_banner.review_already', { ns: 'common' })}
        </Text>
      </View>
    );
  }

  return (
    <Card forceDark variant="filled" padding="md" className="w-full">
      {/* Blocking is about this rider, so it sits by their name, away from
          "Omitir" at the bottom, where a hurried tap could land (TG-114). */}
      <View className="flex-row justify-end">
        <Pressable
          onPress={handleBlockRider}
          style={{ flexDirection: 'row', alignItems: 'center', minHeight: 44, paddingLeft: 12 }}
          accessibilityRole="button"
          accessibilityLabel={t('block.block_rider', { defaultValue: 'Bloquear pasajero' })}
        >
          <Ionicons name="ban-outline" size={14} color="#F87171" />
          <Text variant="caption" style={{ color: '#F87171', marginLeft: 4 }}>
            {t('block.block_rider', { defaultValue: 'Bloquear pasajero' })}
          </Text>
        </Pressable>
      </View>

      {/* Rider avatar + name */}
      <View className="items-center mb-4">
        <Avatar uri={riderAvatarUrl} size={64} name={riderName} />
        <Text variant="body" color="inverse" className="mt-2 font-semibold">
          {riderName}
        </Text>
        <Text variant="caption" color="inverse" className="opacity-50 mt-1">
          {t('ride.rate_rider_subtitle', { defaultValue: '¿Cómo fue tu experiencia con este pasajero?' })}
        </Text>
      </View>

      {/* Star rating */}
      <View
        className="flex-row gap-2 justify-center mb-3"
        accessibilityRole="radiogroup"
        accessibilityLabel={t('ride.rate_rider', { defaultValue: 'Califica al pasajero' })}
      >
        {[1, 2, 3, 4, 5].map((star) => (
          <Pressable
            key={star}
            onPress={() => { setSelectedRating(star); triggerSelection(); }}
            accessibilityRole="radio"
            accessibilityLabel={t('ride.rate_stars', { ns: 'rider', count: star })}
            // `checked` is the one score chosen; the filled stars below are only the look.
            accessibilityState={{ checked: selectedRating === star, selected: selectedRating === star }}
            style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}
          >
            {/* Brand orange, not yellow (TG-114). As a style: a class loses to the text's own color (1.1:1). */}
            <Text
              variant="h3"
              style={{ color: selectedRating && star <= selectedRating ? midnightEmber.accent[500] : midnightEmber.map.text.tertiary }}
            >
              ★
            </Text>
          </Pressable>
        ))}
      </View>

      {/* Tag chips */}
      {categorizedRatingsEnabled && selectedRating && (
        <View className="mb-3">
          <Text variant="bodySmall" color="inverse" className="mb-2 opacity-70">
            {t(selectedRating >= 4 ? 'ride.rating_tags_title' : 'ride.rating_tags_title_low')}
          </Text>
          <View className="flex-row flex-wrap gap-2">
            {(selectedRating >= 4 ? positiveTags : negativeTags).map((tag) => {
              const isSelected = selectedTags.includes(tag);
              return (
                <Pressable
                  key={tag}
                  onPress={() => {
                    setSelectedTags((prev) =>
                      isSelected ? prev.filter((t) => t !== tag) : [...prev, tag],
                    );
                    triggerSelection();
                  }}
                  className={`px-3 py-1.5 rounded-full border ${
                    isSelected
                      ? 'bg-primary-500/20 border-primary-400'
                      : 'bg-neutral-700 border-neutral-600'
                  }`}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: isSelected }}
                  accessibilityLabel={t(`ride.tag_${tag}`)}
                >
                  <Text
                    variant="bodySmall"
                    color={isSelected ? 'accent' : 'inverse'}
                  >
                    {t(`ride.tag_${tag}`)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      )}

      {/* Optional comment */}
      {selectedRating && (
        <View className="mb-3">
          <Input
            placeholder={t('ride.your_comment', { defaultValue: 'Comentario (opcional)' })}
            value={comment}
            onChangeText={setComment}
            multiline
            // submitReviewSchema takes no more: the field must not accept what cannot be sent.
            maxLength={1000}
            numberOfLines={2}
            style={{ minHeight: 60 }}
            variant="dark"
          />
        </View>
      )}

      {/* Buttons */}
      <View className="gap-2">
        {selectedRating && (
          <Button
            title={t('ride.submit_review', { defaultValue: 'Enviar calificación' })}
            size="lg"
            fullWidth
            onPress={handleSubmit}
            loading={submitting}
          />
        )}
        <Button
          title={t('ride.skip_rating', { defaultValue: 'Omitir' })}
          variant="ghost"
          size="md"
          fullWidth
          forceDark
          onPress={onSkip}
        />
      </View>
    </Card>
  );
}
