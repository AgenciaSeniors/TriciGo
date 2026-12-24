import React from 'react';
import { View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useColorScheme } from 'nativewind';
import { colors } from '@tricigo/theme';
import { formatCUP, formatTRC, formatUSD, trcToUsd } from '@tricigo/utils';
import { Text } from './Text';
import { Card } from './Card';

export interface FareBreakdownCardProps {
  /** Title text (e.g. "Fare breakdown") */
  title: string;
  /** Base fare in CUP */
  baseFareCup: number;
  /** Distance in meters */
  distanceM: number;
  /** Rate per km in CUP */
  perKmRateCup: number;
  /** Duration in seconds */
  durationS: number;
  /** Rate per minute in CUP */
  perMinRateCup: number;
  /** Surge multiplier (1.0 = no surge) */
  surgeMultiplier: number;
  /** Surge label (e.g. "Surge pricing 1.5x") — only shown if surge > 1 */
  surgeLabel?: string;
  /** Total fare in CUP */
  totalCup: number;
  /** Total fare in TRC whole units (= CUP, 1:1 peg) */
  totalTrc: number;
  /** Total label (e.g. "Estimated total") */
  totalLabel: string;
  /** Exchange rate: 1 USD = X CUP/TRC (for USD display) */
  exchangeRate?: number;
  /** Discount in CUP whole units (1 CUP = 1 TRC, so valid for both) */
  discountCup?: number;
  /** Discount label */
  discountLabel?: string;
  /** Whether minimum fare was applied */
  minFareApplied?: boolean;
  /** Min fare note text */
  minFareNote?: string;
  /** Fare range min in TRC whole units */
  fareRangeMinTrc?: number;
  /** Fare range max in TRC whole units */
  fareRangeMaxTrc?: number;
  /** Fare range label (e.g. "Rango estimado") */
  fareRangeLabel?: string;
  /** Insurance premium in TRC whole units (shown if > 0) */
  insurancePremiumTrc?: number;
  /** Insurance label (e.g. "Seguro de viaje") */
  insuranceLabel?: string;
  /** Surge type (none, time_based, demand, combined, weather) */
  surgeType?: string;
  /** Weather surge label (e.g. "Tarifa por clima") */
  weatherSurgeLabel?: string;
  /** Wait time charge in CUP (shown if > 0) */
  waitTimeChargeCup?: number;
  /** Wait time minutes (billable) */
  waitTimeMinutes?: number;
  /** Wait time label (e.g. "Tiempo de espera") */
  waitTimeLabel?: string;
  /** Payment method — determines display currency (CUP for cash, TRC for tricicoin) */
  paymentMethod?: 'cash' | 'tricicoin';
  /** Labels for breakdown rows */
  labels: {
    baseFare: string;
    distanceCharge: string;
    timeCharge: string;
    subtotal?: string;
  };
}

export function FareBreakdownCard({
  title,
  baseFareCup,
  distanceM,
  perKmRateCup,
  durationS,
  perMinRateCup,
  surgeMultiplier,
  surgeLabel,
  surgeType,
  weatherSurgeLabel,
  waitTimeChargeCup = 0,
  waitTimeMinutes = 0,
  waitTimeLabel,
  totalCup,
  totalTrc,
  totalLabel,
  exchangeRate = 0,
  // FareBreakdownCardProps exposes this as `discountCup` — we keep
  // the local name `discountTrc` because 1 CUP = 1 TRC, so downstream
  // math is identical regardless of currency label.
  discountCup: discountTrc = 0,
  discountLabel,
  minFareApplied = false,
  minFareNote,
  fareRangeMinTrc,
  fareRangeMaxTrc,
  fareRangeLabel,
  insurancePremiumTrc = 0,
  insuranceLabel,
  paymentMethod = 'cash',
  labels,
}: FareBreakdownCardProps) {
  const { colorScheme } = useColorScheme();
  const detailIconColor = colorScheme === 'dark' ? colors.neutral[400] : colors.neutral[500];
  const distanceKm = distanceM / 1000;
  const durationMin = durationS / 60;
  const finalTrc = totalTrc - discountTrc + insurancePremiumTrc;
  const isTrc = paymentMethod === 'tricicoin';
  const fmt = (cup: number) => isTrc ? formatTRC(cup) : formatCUP(cup);
  const totalDisplay = isTrc ? formatTRC(finalTrc) : formatCUP(totalCup - (discountTrc) + insurancePremiumTrc);
  const totalUsdDisplay = exchangeRate > 0 ? formatUSD(trcToUsd(finalTrc, exchangeRate)) : null;

  return (
    <Card variant="elevated" padding="lg">
      <Text variant="h4" className="mb-4">{title}</Text>

      {/* A2 (2026-06-04): tarifa del viaje (pre-descuento) en vez del itemizado
          base/distancia/tiempo — no suma el total porque la tarifa usa una
          duración NEUTRA oculta (BUG-221), no la duración display que se ve.
          totalCup − descuento + seguro = total, que sí reconcilia. Distancia y
          tiempo van como detalle informativo. */}
      <Row
        label={labels.subtotal ?? labels.baseFare}
        value={fmt(totalCup)}
        detail={`${distanceKm.toFixed(1)} km · ${Math.round(durationMin)} min`}
      />

      {/* Surge indicator */}
      {surgeMultiplier > 1 && (
        <View className={`flex-row items-center mb-2 rounded-lg px-3 py-2 ${
          surgeType === 'weather' ? 'bg-blue-50' : 'bg-orange-50'
        }`}>
          <Ionicons
            name={surgeType === 'weather' ? 'rainy-outline' : 'trending-up-outline'}
            size={16}
            color={surgeType === 'weather' ? '#3b82f6' : '#f97316'}
          />
          {/* The box stays pale in both themes, so its ink does not follow them. */}
          <Text variant="bodySmall" className="ml-2 font-medium" style={{ color: surgeType === 'weather' ? colors.info.dark : colors.warning.dark }}>
            {surgeType === 'weather'
              ? (weatherSurgeLabel ?? 'Weather fare')
              : (surgeLabel ?? 'Dynamic pricing')
            } {surgeMultiplier.toFixed(1)}x
          </Text>
        </View>
      )}

      {/* Wait time charge */}
      {waitTimeChargeCup > 0 && (
        <View className="flex-row justify-between items-center mb-2">
          <View className="flex-row items-center">
            <Ionicons name="time-outline" size={14} color="#f59e0b" />
            <Text variant="bodySmall" className="ml-1 text-amber-600">
              {waitTimeLabel ?? 'Wait time'}
            </Text>
          </View>
          <Text variant="bodySmall" className="text-amber-600">
            +{fmt(waitTimeChargeCup)} ({waitTimeMinutes} min)
          </Text>
        </View>
      )}

      {/* Min fare note */}
      {minFareApplied && minFareNote && (
        <View className="flex-row items-center mb-2">
          <Ionicons name="information-circle-outline" size={14} color={detailIconColor} />
          <Text variant="caption" color="secondary" className="ml-1">
            {minFareNote}
          </Text>
        </View>
      )}

      {/* Discount */}
      {discountTrc > 0 && discountLabel && (
        <View className="flex-row justify-between mb-2">
          <Text variant="bodySmall" className="text-green-600">{discountLabel}</Text>
          <Text variant="bodySmall" className="text-green-600">-{fmt(discountTrc)}</Text>
        </View>
      )}

      {/* Insurance premium */}
      {insurancePremiumTrc > 0 && insuranceLabel && (
        <View className="flex-row justify-between items-center mb-2">
          <View className="flex-row items-center">
            <Ionicons name="shield-checkmark-outline" size={14} color="#3b82f6" />
            <Text variant="bodySmall" className="ml-1 text-blue-500">{insuranceLabel}</Text>
          </View>
          <Text variant="bodySmall" className="text-blue-500">+{fmt(insurancePremiumTrc)}</Text>
        </View>
      )}

      {/* Divider + Total */}
      <View className="h-px bg-neutral-200 my-3" />
      <View accessible accessibilityLabel={`${totalLabel}: ${totalDisplay}`} className="flex-row justify-between items-center">
        <Text variant="h4">{totalLabel}</Text>
        <View className="items-end">
          <Text variant="h3" color="accent">{totalDisplay}</Text>
          {totalUsdDisplay && (
            <Text variant="caption" color="secondary">{'\u2248'} {totalUsdDisplay}</Text>
          )}
        </View>
      </View>

      {/* Fare range */}
      {fareRangeMinTrc != null && fareRangeMaxTrc != null && fareRangeMinTrc !== fareRangeMaxTrc && (
        <View className="flex-row items-center mt-2">
          <Ionicons name="swap-horizontal-outline" size={14} color={detailIconColor} />
          <Text variant="caption" color="secondary" className="ml-1">
            {fareRangeLabel ?? 'Rango estimado'}: {fmt(fareRangeMinTrc)} – {fmt(fareRangeMaxTrc)}
          </Text>
        </View>
      )}
    </Card>
  );
}

/** Helper row component */
function Row({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  detail?: string;
}) {
  return (
    <View
      accessible
      accessibilityLabel={`${label}: ${value}${detail ? `, ${detail}` : ''}`}
      className="flex-row justify-between mb-2"
    >
      <View className="flex-1">
        <Text variant="bodySmall" color="secondary">{label}</Text>
        {detail && (
          <Text variant="caption" color="tertiary">{detail}</Text>
        )}
      </View>
      <Text variant="bodySmall">{value}</Text>
    </View>
  );
}
