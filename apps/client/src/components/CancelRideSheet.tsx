import React, { useEffect, useState } from 'react';
import { View, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { BottomSheet } from '@tricigo/ui/BottomSheet';
import { cancelPenaltyNotice, triggerHaptic } from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n';
import { colors } from '@tricigo/theme';
import {
  type CancellationRatingImpact,
  type CancellationReasonCode,
  PASSENGER_CANCELLATION_REASONS,
} from '@tricigo/types';

interface CancelRideSheetProps {
  visible: boolean;
  onClose: () => void;
  onConfirm: (reason: CancellationReasonCode) => void;
  /** Whether cancel is in progress */
  isLoading: boolean;
  /** Projected rating impact of cancelling now (stars, not money). `null` means
   *  the preview couldn't be computed (transient error) — distinct from a real
   *  no-penalty result. */
  ratingImpact?: CancellationRatingImpact | null;
  /** Whether the rating-impact preview is still being fetched. */
  previewLoading?: boolean;
  /** Current ride status for emotional driver context */
  rideStatus?: string | null;
}

// Static keys, so the TG-92 key test can check them; the default is the
// Spanish of each key.
const REASON_LABELS: Record<CancellationReasonCode, { labelKey: string; defaultLabel: string }> = {
  changed_plans: { labelKey: 'ride.cancel_reason_changed_plans', defaultLabel: 'Cambié de planes' },
  driver_delay: { labelKey: 'ride.cancel_reason_driver_delay', defaultLabel: 'El conductor se demora' },
  wrong_price: { labelKey: 'ride.cancel_reason_wrong_price', defaultLabel: 'El precio no es el que esperaba' },
  safety: { labelKey: 'ride.cancel_reason_safety', defaultLabel: 'Me siento inseguro/a' },
  other: { labelKey: 'ride.cancel_reason_other', defaultLabel: 'Otra razón' },
  // Not offered to passengers (PASSENGER_CANCELLATION_REASONS), but typed for
  // completeness: the wording that names the reason on a canceled ride.
  no_show: { labelKey: 'common:cancel_reason.no_show', defaultLabel: 'El pasajero no apareció' },
  passenger_gone: { labelKey: 'common:cancel_reason.passenger_gone', defaultLabel: 'El pasajero ya no estaba' },
  breakdown: { labelKey: 'common:cancel_reason.breakdown', defaultLabel: 'Avería del vehículo' },
  emergency: { labelKey: 'common:cancel_reason.emergency', defaultLabel: 'Emergencia' },
  too_far: { labelKey: 'common:cancel_reason.too_far', defaultLabel: 'La recogida estaba muy lejos' },
  accepted_by_mistake: { labelKey: 'common:cancel_reason.accepted_by_mistake', defaultLabel: 'El conductor aceptó por error' },
  rider_asked: { labelKey: 'common:cancel_reason.rider_asked', defaultLabel: 'El pasajero pidió cancelar' },
  cant_find_rider: {
    labelKey: 'common:cancel_reason.cant_find_rider',
    defaultLabel: 'El conductor no encontró al pasajero o la dirección',
  },
};

function formatStars(value: number | null | undefined): string {
  return typeof value === 'number' ? value.toFixed(1) : '—';
}

function CancelRideSheetInner({
  visible,
  onClose,
  onConfirm,
  isLoading,
  ratingImpact,
  previewLoading,
  rideStatus,
}: CancelRideSheetProps) {
  const { t } = useTranslation('rider');
  const [reason, setReason] = useState<CancellationReasonCode | null>(null);

  // Haptic warning on open + reset the reason each time the sheet opens.
  useEffect(() => {
    if (visible) {
      triggerHaptic('warning');
      setReason(null);
    }
  }, [visible]);

  // An exempt reason (safety) overrides the projected penalty client-side, so
  // the passenger sees "no penalty" the moment they pick it — matching what the
  // server will do (migration 00486).
  const notice = cancelPenaltyNotice({ reason, ratingImpact, previewLoading });
  const hasStarFigures =
    typeof ratingImpact?.stars_before === 'number' &&
    typeof ratingImpact?.stars_after === 'number';

  const handleConfirm = () => {
    if (!reason) return;
    onConfirm(reason);
  };

  return (
    <BottomSheet visible={visible} onClose={onClose}>
      {/* Header */}
      <View className="flex-row items-center mb-4">
        <Ionicons name="warning" size={24} color={colors.warning.DEFAULT} />
        <Text variant="h4" className="ml-2">
          {t('ride.cancel_title', { defaultValue: 'Cancelar viaje' })}
        </Text>
      </View>

      {/* Emotional driver context */}
      {rideStatus === 'driver_en_route' && (
        <View className="rounded-xl px-4 py-3 mb-3 bg-amber-50 dark:bg-amber-900/30 border border-amber-200 dark:border-amber-700">
          <View className="flex-row items-center">
            <Ionicons name="car" size={18} color={colors.warning.DEFAULT} />
            <Text variant="body" className="ml-2 text-amber-800 dark:text-amber-200 font-medium">
              {t('ride.cancel_driver_coming', { defaultValue: 'Tu conductor viene en camino' })}
            </Text>
          </View>
        </View>
      )}
      {rideStatus === 'arrived_at_pickup' && (
        <View className="rounded-xl px-4 py-3 mb-3 bg-amber-50 dark:bg-amber-900/30 border border-amber-200 dark:border-amber-700">
          <View className="flex-row items-center">
            <Ionicons name="location" size={18} color={colors.warning.DEFAULT} />
            <Text variant="body" className="ml-2 text-amber-800 dark:text-amber-200 font-medium">
              {t('ride.cancel_driver_waiting', { defaultValue: 'Tu conductor te está esperando' })}
            </Text>
          </View>
        </View>
      )}

      {/* Reason picker (structured — migration 00486) */}
      <Text variant="caption" color="secondary" className="mb-2">
        {t('ride.cancel_reason_label', { defaultValue: '¿Por qué cancelas?' })}
      </Text>
      <View className="mb-4">
        {PASSENGER_CANCELLATION_REASONS.map((code) => {
          const selected = reason === code;
          return (
            <Pressable
              key={code}
              onPress={() => { triggerHaptic('light'); setReason(code); }}
              disabled={isLoading}
              className={`flex-row items-center rounded-xl px-4 py-3 mb-2 border ${
                selected
                  ? 'border-primary-500 bg-primary-50 dark:bg-primary-900/20'
                  : 'border-neutral-200 dark:border-neutral-700'
              }`}
            >
              <Ionicons
                name={selected ? 'radio-button-on' : 'radio-button-off'}
                size={18}
                color={selected ? colors.primary[500] : colors.neutral[400]}
              />
              <Text variant="body" className="ml-2">
                {t(REASON_LABELS[code].labelKey, { defaultValue: REASON_LABELS[code].defaultLabel })}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {/* Rating impact (replaces the old money fee block). Only meaningful once
          a reason is chosen; an exempt reason flips it to "no penalty". */}
      {notice === 'penalized' ? (
        <View className="rounded-xl px-4 py-3 mb-4 bg-amber-50 dark:bg-amber-900/30 border border-amber-200 dark:border-amber-700">
          <View className="flex-row items-center">
            <Ionicons name="star-half" size={18} color={colors.warning.DEFAULT} />
            <Text variant="h4" className="ml-2 font-bold text-amber-800 dark:text-amber-200">
              {t('ride.cancel_rating_drop', { defaultValue: 'Tu calificación bajará' })}
            </Text>
          </View>
          {hasStarFigures && (
            <View className="flex-row items-center mt-1">
              <Ionicons name="star" size={14} color={colors.warning.DEFAULT} />
              <Text variant="body" className="ml-1 text-amber-700 dark:text-amber-300 font-semibold">
                {formatStars(ratingImpact?.stars_before)}
              </Text>
              <Ionicons name="arrow-forward" size={14} color={colors.warning.DEFAULT} style={{ marginHorizontal: 6 }} />
              <Ionicons name="star" size={14} color={colors.warning.DEFAULT} />
              <Text variant="body" className="ml-1 text-amber-700 dark:text-amber-300 font-semibold">
                {formatStars(ratingImpact?.stars_after)}
              </Text>
            </View>
          )}
          <Text variant="caption" className="text-amber-600 dark:text-amber-400 mt-1">
            {t('ride.cancel_rating_caption', {
              defaultValue: 'Cancelar tarde baja tu reputación y la prioridad de tus próximos viajes.',
            })}
          </Text>
        </View>
      ) : notice === 'none' || notice === 'none_safety' ? (
        <View className="rounded-xl px-4 py-3 mb-4 bg-green-50 dark:bg-green-900/30 border border-green-200 dark:border-green-700">
          <View className="flex-row items-center">
            <Ionicons name="checkmark-circle" size={16} color={colors.success.DEFAULT} />
            <Text variant="body" className="ml-2 text-green-700 dark:text-green-300 font-medium">
              {t('ride.cancel_no_penalty', { defaultValue: 'Sin penalización' })}
            </Text>
          </View>
          {notice === 'none_safety' && (
            <Text variant="caption" className="text-green-700 dark:text-green-300 mt-1">
              {t('ride.cancel_no_penalty_safety', {
                defaultValue: 'Cancelar por seguridad nunca baja tu calificación.',
              })}
            </Text>
          )}
        </View>
      ) : notice === 'unknown' ? (
        // Preview couldn't be computed (transient error). Don't claim "no
        // penalty" — the server may still apply one. Show a neutral notice.
        <View className="rounded-xl px-4 py-3 mb-4 bg-neutral-50 dark:bg-neutral-800/40 border border-neutral-200 dark:border-neutral-700">
          <View className="flex-row items-center">
            <Ionicons name="help-circle-outline" size={16} color={colors.neutral[400]} />
            <Text variant="body" className="ml-2 text-neutral-600 dark:text-neutral-300 font-medium">
              {t('ride.cancel_impact_unknown', { defaultValue: 'No pudimos calcular el impacto en tu calificación' })}
            </Text>
          </View>
        </View>
      ) : null}

      {/* Action buttons */}
      <Button
        title={t('ride.cancel_confirm', { defaultValue: 'Sí, cancelar' })}
        variant="danger"
        size="lg"
        fullWidth
        onPress={handleConfirm}
        loading={isLoading}
        disabled={isLoading || !reason}
        className="mb-2"
      />
      <Button
        title={t('ride.cancel_go_back', { defaultValue: 'Mantener viaje' })}
        variant="outline"
        size="lg"
        fullWidth
        onPress={onClose}
        disabled={isLoading}
      />
    </BottomSheet>
  );
}

export const CancelRideSheet = React.memo(CancelRideSheetInner);
