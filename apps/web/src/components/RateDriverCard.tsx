'use client';

// Rate the driver of a completed ride, on /track/[id] and on the ride detail
// (/rides/[id], as the app's detail, TG-82). Only /track had it, and it sent
// the driver's profile id as reviewee_id, which is a users.id: the server
// refused every rating made on the web and the page said nothing (TG-131).

import { useEffect, useState } from 'react';
import { reviewService, useFeatureFlag, useRideReviewCheck } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { useReadAgain } from '@/hooks/useReadAgain';
import { trackRideRated } from '@/lib/rideEvents';
import { useOneAtATime } from '@/lib/useOneAtATime';
import { FormButton, FormMessage } from './FormField';
import { Button } from './ui/Button';
import { ChoiceMark } from './ui/ChoiceMark';
import './rate-driver.css';

// Same fallback tags as the app's RideCompleteView, behind the same flag.
const FALLBACK_POSITIVE_TAGS = ['clean_vehicle', 'great_conversation', 'expert_navigation', 'smooth_driving', 'went_above_and_beyond'];
const FALLBACK_NEGATIVE_TAGS = ['dirty_vehicle', 'unsafe_driving', 'rude_behavior', 'wrong_route', 'long_wait'];
// A tag's label is the rider key ride.tag_<key> (es/en/pt), as in the app;
// these are its Spanish defaults.
const TAG_DEFAULTS: Record<string, { defaultLabel: string }> = {
  clean_vehicle: { defaultLabel: 'Vehículo limpio' },
  great_conversation: { defaultLabel: 'Gran conversación' },
  expert_navigation: { defaultLabel: 'Navegación experta' },
  smooth_driving: { defaultLabel: 'Manejo suave' },
  went_above_and_beyond: { defaultLabel: 'Fue más allá' },
  dirty_vehicle: { defaultLabel: 'Vehículo sucio' },
  unsafe_driving: { defaultLabel: 'Manejo inseguro' },
  rude_behavior: { defaultLabel: 'Comportamiento grosero' },
  wrong_route: { defaultLabel: 'Ruta incorrecta' },
  long_wait: { defaultLabel: 'Espera larga' },
};

interface Props {
  rideId: string;
  reviewerId: string;
  /** users.id of the driver (RideWithDriver.driver_user_id), never rides.driver_id. */
  driverUserId: string;
  driverName?: string | null;
  /** A delivery: the question is about the package. */
  delivery?: boolean;
  /** The ride was for someone else (TG-10): who rates did not travel. `name` is null until it is known. */
  guest?: { name: string | null } | null;
  /** Of the card itself, which is only there when there is something to rate. */
  className?: string;
  /** The ride can be rated now (true), or it is rated already (false). */
  onCanRate?: (canRate: boolean) => void;
}

export function RateDriverCard({ rideId, reviewerId, driverUserId, driverName, delivery = false, guest = null, className = '', onCanRate }: Props) {
  const { t } = useTranslation('rider');
  // An earlier rating cannot be changed, so nothing shows until the server says
  // there is none. A read that failed says so and asks again.
  const { state: check, checking, checkAgain } = useRideReviewCheck(rideId, reviewerId);
  useReadAgain(checkAgain, check === 'failed');
  const [sent, setSent] = useState(false);
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const oneAtATime = useOneAtATime();
  const [failed, setFailed] = useState(false);

  const canRate = check === 'open' && !sent;
  useEffect(() => {
    onCanRate?.(canRate);
  }, [canRate, onCanRate]);

  const tagsEnabled = useFeatureFlag('categorized_ratings_enabled');
  const [positiveTags, setPositiveTags] = useState(FALLBACK_POSITIVE_TAGS);
  const [negativeTags, setNegativeTags] = useState(FALLBACK_NEGATIVE_TAGS);
  useEffect(() => {
    if (!tagsEnabled) return;
    Promise.all([
      reviewService.getTagDefinitions('rider_to_driver', 'positive'),
      reviewService.getTagDefinitions('rider_to_driver', 'negative'),
    ]).then(([pos, neg]) => {
      if (pos.length > 0) setPositiveTags(pos.map((d) => d.key));
      if (neg.length > 0) setNegativeTags(neg.map((d) => d.key));
    }).catch(() => { /* use fallback keys */ });
  }, [tagsEnabled]);

  // A tag picked at 3 stars must not travel, hidden, with a 5-star rating.
  const positive = rating >= 4;
  useEffect(() => { setTags([]); }, [positive]);

  const submit = () => oneAtATime(async () => {
    if (!rating) return;
    setSubmitting(true);
    setFailed(false);
    try {
      await reviewService.submitReview({
        ride_id: rideId,
        reviewer_id: reviewerId,
        reviewee_id: driverUserId,
        rating: rating as 1 | 2 | 3 | 4 | 5,
        comment: comment.trim() || undefined,
        tags: tagsEnabled && tags.length > 0 ? tags : undefined,
      });
      setSent(true);
      trackRideRated(rideId, rating);
    } catch (err) {
      console.error('Review submission failed:', err);
      setFailed(true);
    } finally {
      setSubmitting(false);
    }
  });

  const card = `rate-driver ${className}`.trim();
  if (sent) {
    return (
      <div role="status" className={card}>
        <h2>{t('ride.review_thanks')}</h2>
        <p>{t('web:track.review_helps')}</p>
      </div>
    );
  }

  if (check === 'failed') {
    return (
      <div className={card}>
        <p role="status" style={{ marginBottom: '0.75rem' }}>{t('ride.review_check_failed')}</p>
        <Button wide onClick={checkAgain} disabled={checking}>{t('common:retry')}</Button>
      </div>
    );
  }
  if (check !== 'open') return null;

  const driver = driverName?.split(' ')[0];
  const question = delivery
    ? (driver ? t('delivery_trip.rate_driver_named', { name: driver }) : t('delivery_trip.rate_driver'))
    : guest
      ? (guest.name && driver ? t('web:guest_ride.rate_question', { name: guest.name, driver }) : t('web:guest_ride.rate_question_ride'))
      : driver ? t('ride.rate_driver_named', { name: driver }) : t('ride.rate_driver');
  return (
    <div className={card}>
      <h2>{t('ride.rate_driver_cta')}</h2>
      <p>{question}</p>
      <div className="rate-driver-stars" role="group" aria-label={question}>
        {[1, 2, 3, 4, 5].map((star) => (
          <button
            key={star}
            type="button"
            onClick={() => setRating(star)}
            aria-label={t('ride.rate_stars', { count: star })}
            aria-pressed={rating === star}
            data-on={star <= rating ? '' : undefined}
          >
            <svg aria-hidden="true" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round">
              <path d="m12 2.6 2.9 5.9 6.5.9-4.7 4.6 1.1 6.5-5.8-3.1-5.8 3.1 1.1-6.5L2.6 9.4l6.5-.9z" />
            </svg>
          </button>
        ))}
      </div>
      {rating > 0 && (
        <>
          {tagsEnabled && (
            <>
              <p>{t(positive ? 'web:track.rating_tags_title' : 'web:track.rating_tags_title_low')}</p>
              <div className="rate-driver-tags">
                {(positive ? positiveTags : negativeTags).slice(0, 3).map((key) => {
                  const on = tags.includes(key);
                  return (
                    <button key={key} type="button" aria-pressed={on} onClick={() => setTags((prev) => (on ? prev.filter((x) => x !== key) : [...prev, key]))}>
                      {on && <ChoiceMark />}
                      {t(`ride.tag_${key}`, { defaultValue: TAG_DEFAULTS[key]?.defaultLabel ?? key })}
                    </button>
                  );
                })}
              </div>
            </>
          )}
          <textarea
            className="input-base"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder={t('ride.rate_placeholder')}
            aria-label={t('ride.rate_placeholder')}
            maxLength={1000}
            rows={2}
          />
        </>
      )}
      {failed && <div style={{ marginBottom: '0.75rem' }}><FormMessage tone="error">{t('common:errors.review_submit_failed')}</FormMessage></div>}
      <FormButton id="rate-driver-send" onClick={() => { void submit(); }} disabled={!rating || submitting} busy={submitting} missing={rating ? null : t('web:track.rate_pick')}>
        {t('ride.submit_review')}
      </FormButton>
    </div>
  );
}
