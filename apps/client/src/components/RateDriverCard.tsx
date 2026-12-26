import React, { useState } from 'react';
import { View, Pressable, TextInput } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Toast from 'react-native-toast-message';
import { Ionicons } from '@expo/vector-icons';
import { Card } from '@tricigo/ui/Card';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { useTranslation } from '@tricigo/i18n';
import { sendReviewOrQueue } from '@tricigo/api/lib/offlineMutations';
import { logger, triggerHaptic } from '@tricigo/utils';
import { colors } from '@tricigo/theme';
import { useThemeStore } from '@/stores/theme.store';

const PENDING_REVIEW_KEY = '@tricigo/pending_review_ride_id';

interface RateDriverCardProps {
  rideId: string;
  reviewerId: string;
  driverUserId: string;
  driverName?: string | null;
  onRated: () => void;
}

/**
 * Rate the driver from the ride detail (TG-82). A rider who had the app closed
 * when the ride ended never saw the end-of-ride screen and had no other place
 * to rate. The server decides who may rate: rev_insert / can_review_ride accept
 * the rider of a completed ride, once per ride.
 */
export function RateDriverCard({ rideId, reviewerId, driverUserId, driverName, onRated }: RateDriverCardProps) {
  const { t } = useTranslation('rider');
  const isDark = useThemeStore((s) => s.resolvedScheme) === 'dark';
  const [rating, setRating] = useState<number | null>(null);
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const firstName = driverName?.split(' ')[0];

  const handleSubmit = async () => {
    if (!rating || submitting) return;
    setSubmitting(true);
    try {
      const delivery = await sendReviewOrQueue({
        ride_id: rideId,
        reviewer_id: reviewerId,
        reviewee_id: driverUserId,
        rating: rating as 1 | 2 | 3 | 4 | 5,
        comment: comment.trim() || undefined,
      });
      // The end-of-ride screen would come back for this ride on the next
      // launch; it is rated now.
      const pending = await AsyncStorage.getItem(PENDING_REVIEW_KEY).catch(() => null);
      if (pending === rideId) await AsyncStorage.removeItem(PENDING_REVIEW_KEY).catch(() => {});
      triggerHaptic('success');
      Toast.show(delivery === 'sent'
        ? { type: 'success', text1: t('ride.review_thanks') }
        : delivery === 'already'
        ? { type: 'info', text1: t('offline_banner.review_already', { ns: 'common' }) }
        : { type: 'info', text1: t('offline_banner.review_queued', { ns: 'common' }), text2: t('offline_banner.queued_note', { ns: 'common' }) });
      onRated();
    } catch (err) {
      logger.error('Error submitting review from ride detail', { error: String(err) });
      Toast.show({ type: 'error', text1: t('errors.review_submit_failed', { ns: 'common' }) });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card variant="elevated" padding="lg" className="mb-4">
      <Text variant="h4" className="mb-1">{t('ride.rate_driver_cta')}</Text>
      <Text variant="caption" color="secondary" className="mb-3">
        {firstName ? t('ride.rate_driver_named', { name: firstName }) : t('ride.rate_driver')}
      </Text>
      <View className="flex-row gap-2 mb-3" accessibilityRole="radiogroup" accessibilityLabel={t('ride.rate_driver')}>
        {[1, 2, 3, 4, 5].map((star) => (
          <Pressable
            key={star}
            onPress={() => { setRating(star); triggerHaptic('light'); }}
            hitSlop={6}
            accessibilityRole="radio"
            accessibilityState={{ checked: rating === star }}
            accessibilityLabel={t('ride.rate_stars', { count: star })}
          >
            <Ionicons
              name={rating != null && star <= rating ? 'star' : 'star-outline'}
              size={32}
              color={rating != null && star <= rating ? colors.brand.orange : colors.neutral[400]}
            />
          </Pressable>
        ))}
      </View>
      {rating != null && (
        <TextInput
          value={comment}
          onChangeText={setComment}
          placeholder={t('ride.rate_placeholder')}
          placeholderTextColor={isDark ? colors.neutral[400] : colors.text.tertiary}
          maxLength={1000}
          multiline
          className="dark:bg-cuban-dark-elev2 border border-neutral-200 dark:border-cuban-dark-border rounded-xl px-3 py-2 mb-3 text-neutral-900 dark:text-white"
          accessibilityLabel={t('ride.rate_placeholder')}
        />
      )}
      <Button
        title={t('ride.submit_review')}
        onPress={handleSubmit}
        disabled={!rating || submitting}
        loading={submitting}
        size="lg"
        fullWidth
      />
    </Card>
  );
}
