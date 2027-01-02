/**
 * PeriodTabs — Midnight Ember edition (PR-B).
 *
 * Pill-shaped tab row: `Hoy / Semana / Mes`.
 *
 * v2 tokenization: active tab background swapped from a raw `#FF4D00`
 * to `midnightEmber.accent[500]`; the inactive background uses
 * `screen.bg.sunken` and the inactive label uses
 * `screen.text.secondary` so the interactive contrast follows the
 * system instead of a hard-coded hex pair.
 */
import React from 'react';
import { View, Pressable, useWindowDimensions } from 'react-native';
import { Text } from '@tricigo/ui/Text';
import { useTranslation } from '@tricigo/i18n';
import { colors, midnightEmber } from '@tricigo/theme';

export type Period = 'day' | 'week' | 'month';

interface PeriodTabsProps {
  period: Period;
  onChange: (p: Period) => void;
}

export function PeriodTabs({ period, onChange }: PeriodTabsProps) {
  const { t } = useTranslation('driver');
  const largeText = useWindowDimensions().fontScale > 1.3;

  const labels: Record<Period, string> = {
    day: t('earnings.today', { defaultValue: 'Hoy' }),
    week: t('earnings.week', { defaultValue: 'Semana' }),
    month: t('earnings.month', { defaultValue: 'Mes' }),
  };

  return (
    <View
      className="flex-row gap-2 mb-4"
      accessibilityRole="tablist"
    >
      {(['day', 'week', 'month'] as Period[]).map((p) => {
        const active = period === p;
        return (
          <Pressable
            key={p}
            onPress={() => onChange(p)}
            className="min-h-[48px] justify-center rounded-full items-center"
            // With large text each tab takes what its name needs: in thirds, "Semana" broke at 320 dp (TG-513).
            style={{
              ...(largeText ? { flexGrow: 1, flexShrink: 1, paddingHorizontal: 8 } : { flex: 1 }),
              backgroundColor: active
                ? midnightEmber.accent[500]
                : midnightEmber.screen.bg.sunken,
            }}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            accessibilityLabel={labels[p]}
          >
            <Text
              variant="bodySmall"
              className="font-semibold"
              style={{
                color: active
                  ? colors.brand.black
                  : midnightEmber.screen.text.secondary,
              }}
            >
              {labels[p]}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
