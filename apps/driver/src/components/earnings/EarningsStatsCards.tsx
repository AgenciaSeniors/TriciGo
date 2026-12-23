import React, { useState } from 'react';
import { View, Pressable } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '@tricigo/ui/Text';
import { Card } from '@tricigo/ui/Card';
import { useTranslation } from '@tricigo/i18n';
import { formatCUP } from '@tricigo/utils';
import { midnightEmber } from '@tricigo/theme';

const surfaceStyle = {
  backgroundColor: midnightEmber.screen.bg.surface,
  borderWidth: 1,
  borderColor: midnightEmber.screen.line.default,
  borderRadius: midnightEmber.radius.card,
  ...midnightEmber.shadow.card,
};

export interface PeriodStats {
  totalEarnings: number;
  totalCommission: number;
  totalTips: number;
  /** What the server paid for the riders' discounts, read from the ledger (TG-109). */
  totalDiscountCovers: number;
  /** The ledger could not be read for some trip's cover: the net and the cover are approximate. */
  coversUnknown?: boolean;
  netEarnings: number;
  completedCount: number;
  avgPerTrip: number;
  totalHours: number;
  ridesPerHour: number;
}

interface EarningsStatsCardsProps {
  stats: PeriodStats;
  avgRating: number | null;
  totalReviews: number;
}

export function EarningsStatsCards({
  stats,
  avgRating,
  totalReviews,
}: EarningsStatsCardsProps) {
  const { t } = useTranslation('driver');
  const [moreOpen, setMoreOpen] = useState(false);

  return (
    <>
      {/* ── Rating + Más métricas toggle ──
          Plain styles, and cards that grow from their content (flexGrow) instead
          of flex-1. With flex-1 each card had a zero flex basis inside a
          Pressable whose height came from that same card; on the first layout
          the row came out zero-high and "Actividad por hora", drawn after it,
          covered both cards until the period changed (TG-97, improvement 8). */}
      <View style={{ flexDirection: 'row', gap: 12, marginBottom: 16 }}>
        <Pressable
          onPress={() => router.push('/profile/reviews')}
          accessibilityRole="button"
          accessibilityLabel={t('earnings.see_reviews', { defaultValue: 'Ver reseñas' })}
          style={{ flex: 1 }}
        >
          <Card variant="filled" padding="md" style={{ ...surfaceStyle, flexGrow: 1 }}>
            <Text
              variant="badge"
              style={{ color: midnightEmber.screen.text.secondary }}
            >
              {t('earnings.rating')}
            </Text>
            <View className="flex-row items-center mt-1">
              <Text
                variant="metric"
                style={{
                  color: midnightEmber.screen.text.primary,
                  marginRight: 4,
                }}
              >
                {avgRating != null ? `★ ${avgRating.toFixed(1)}` : '★ —'}
              </Text>
              {totalReviews > 0 && (
                <Text
                  variant="badge"
                  style={{ color: midnightEmber.screen.text.secondary }}
                >
                  ({totalReviews})
                </Text>
              )}
            </View>
            <Text
              variant="badge"
              style={{ color: midnightEmber.accent[500], marginTop: 4 }}
            >
              {t('earnings.see_reviews', { defaultValue: 'Ver reseñas' })} →
            </Text>
          </Card>
        </Pressable>

        <Pressable
          onPress={() => setMoreOpen((p) => !p)}
          accessibilityRole="button"
          accessibilityState={{ expanded: moreOpen }}
          accessibilityLabel={
            moreOpen
              ? t('earnings.hide_metrics', { defaultValue: 'Ocultar métricas' })
              : t('earnings.more_metrics', { defaultValue: 'Más métricas' })
          }
          style={{ flex: 1 }}
        >
          <Card
            variant="filled"
            padding="md"
            style={{
              ...surfaceStyle,
              flexGrow: 1,
              alignItems: 'center',
              justifyContent: 'center',
              minHeight: 96,
            }}
          >
            <Ionicons
              name={moreOpen ? 'chevron-up' : 'add'}
              size={20}
              color={midnightEmber.accent[500]}
            />
            <Text
              variant="badge"
              style={{
                color: midnightEmber.accent[500],
                marginTop: 4,
                fontWeight: '600',
              }}
            >
              {moreOpen
                ? t('earnings.hide_metrics', { defaultValue: 'Ocultar métricas' })
                : t('earnings.more_metrics', { defaultValue: 'Más métricas' })}
            </Text>
          </Card>
        </Pressable>
      </View>

      {/* ── Más métricas (collapsible drawer) ── */}
      {moreOpen && (
        <View className="mb-4">
          <View className="flex-row gap-3">
            <Card variant="filled" padding="md" className="flex-1" style={surfaceStyle}>
              <Text
                variant="badge"
                style={{ color: midnightEmber.screen.text.secondary }}
              >
                {t('earnings.avg_per_trip', { defaultValue: 'Promedio' })}
              </Text>
              <Text
                variant="metric"
                style={{ color: midnightEmber.screen.text.primary, marginTop: 4 }}
              >
                {formatCUP(stats.avgPerTrip)}
              </Text>
            </Card>
            <Card variant="filled" padding="md" className="flex-1" style={surfaceStyle}>
              <Text
                variant="badge"
                style={{ color: midnightEmber.screen.text.secondary }}
              >
                {t('earnings.rides_per_hour', { defaultValue: 'Viajes/h' })}
              </Text>
              <Text
                variant="metric"
                style={{ color: midnightEmber.screen.text.primary, marginTop: 4 }}
              >
                {stats.totalHours > 0 ? stats.ridesPerHour.toFixed(1) : '—'}
              </Text>
            </Card>
          </View>
        </View>
      )}
    </>
  );
}
