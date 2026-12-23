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
  /** The ride can be rated now (true), or it is rated already (false). */
  onCanRate?: (canRate: boolean) => void;
}

export function RateDriverCard({ rideId, reviewerId, driverUserId, driverName, onCanRate }: Props) {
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

  const submit = async () => {
    if (!rating || submitting) return;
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
  };

  if (sent) {
    return (
      <div role="status" style={{ textAlign: 'center' }}>
        <p style={{ margin: 0, fontWeight: 700, color: 'var(--text-primary)' }}>{t('ride.review_thanks')}</p>
        <p style={{ margin: '0.25rem 0 0', fontSize: '0.875rem', color: 'var(--text-secondary)' }}>{t('web:track.review_helps')}</p>
      </div>
    );
  }

  if (check === 'failed') {
    return (
      <div role="status" style={{ textAlign: 'center' }}>
        <p style={{ margin: '0 0 0.75rem', fontSize: '0.875rem', color: 'var(--text-secondary)' }}>{t('ride.review_check_failed')}</p>
        <button
          type="button"
          onClick={checkAgain}
          disabled={checking}
          style={{ minHeight: 44, padding: '0 1.25rem', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg-card)', color: 'var(--text-primary)', fontWeight: 600, fontSize: '0.875rem', cursor: checking ? 'wait' : 'pointer', opacity: checking ? 0.6 : 1 }}
        >
          {t('common:retry')}
        </button>
      </div>
    );
  }
  if (check !== 'open') return null;

  const firstName = driverName?.split(' ')[0];
  return (
    <div style={{ textAlign: 'center' }}>
      <h2 style={{ fontSize: '1.05rem', fontWeight: 700, margin: '0 0 0.25rem', color: 'var(--text-primary)' }}>{t('ride.rate_driver_cta')}</h2>
      <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', margin: '0 0 0.75rem' }}>
        {firstName ? t('ride.rate_driver_named', { name: firstName }) : t('ride.rate_driver')}
      </p>
      <div style={{ display: 'flex', justifyContent: 'center', gap: '0.25rem', marginBottom: '0.75rem' }}>
        {[1, 2, 3, 4, 5].map((star) => (
          <button
            key={star}
            type="button"
            onClick={() => setRating(star)}
            aria-label={t('ride.rate_stars', { count: star })}
            aria-pressed={rating === star}
            style={{ minWidth: 44, minHeight: 44, background: 'none', border: 'none', cursor: 'pointer', fontSize: '2rem', lineHeight: 1, color: star <= rating ? '#F59E0B' : '#9CA3AF' }}
          >
            ★
          </button>
        ))}
      </div>
      {rating > 0 && (
        <>
          {tagsEnabled && (
            <div style={{ marginBottom: '0.75rem' }}>
              <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', margin: '0 0 0.5rem' }}>{t(positive ? 'web:track.rating_tags_title' : 'web:track.rating_tags_title_low')}</p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', justifyContent: 'center' }}>
                {(positive ? positiveTags : negativeTags).slice(0, 3).map((key) => {
                  const on = tags.includes(key);
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setTags((prev) => (on ? prev.filter((x) => x !== key) : [...prev, key]))}
                      style={{
                        padding: '0.35rem 0.7rem', borderRadius: '999px', fontSize: '0.75rem', fontWeight: 600, cursor: 'pointer',
                        border: on ? '2px solid var(--primary)' : '1px solid var(--border)',
                        background: on ? 'rgba(255,77,0,0.08)' : 'var(--bg-card)',
                        color: on ? 'var(--primary-text)' : 'var(--text-secondary)',
                      }}
                    >
                      {t(`ride.tag_${key}`, { defaultValue: TAG_DEFAULTS[key]?.defaultLabel ?? key })}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          <textarea
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder={t('ride.rate_placeholder')}
            aria-label={t('ride.rate_placeholder')}
            maxLength={1000}
            rows={2}
            style={{ width: '100%', boxSizing: 'border-box', padding: '0.75rem', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg-card)', color: 'var(--text-primary)', fontFamily: 'inherit', fontSize: '0.875rem', resize: 'none', marginBottom: '0.75rem' }}
          />
        </>
      )}
      {failed && (
        <p role="alert" style={{ margin: '0 0 0.75rem', fontSize: '0.85rem', color: 'var(--error)' }}>{t('common:errors.review_submit_failed')}</p>
      )}
      <button
        type="button"
        onClick={() => { void submit(); }}
        disabled={!rating || submitting}
        style={{ width: '100%', minHeight: 44, borderRadius: 8, border: 'none', background: 'var(--primary)', color: 'var(--on-primary)', fontWeight: 700, fontSize: '0.9375rem', cursor: !rating || submitting ? 'not-allowed' : 'pointer', opacity: !rating || submitting ? 0.6 : 1 }}
      >
        {t('ride.submit_review')}
      </button>
    </div>
  );
}
