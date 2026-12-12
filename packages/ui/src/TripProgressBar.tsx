import React, { useEffect, useRef } from 'react';
import { View, Animated, Easing, StyleSheet } from 'react-native';
import { useColorScheme } from 'nativewind';
import { colors } from '@tricigo/theme';
import { Text } from './Text';

export interface TripProgressBarProps {
  /** Progress percentage (0-100) */
  progressPercent: number;
  /** Pre-formatted distance remaining, e.g. "3.2" */
  distanceRemainingKm: string;
  /** Estimated minutes to arrival, null when unknown */
  etaMinutes: number | null;
  /** Formatted arrival time string, e.g. "3:45pm" */
  arrivalTime: string | null;
  /** Show calculating pulse animation on the filled bar */
  isCalculating?: boolean;
  /** Label for distance remaining, e.g. "3.2 km restantes" */
  distanceLabel?: string;
  /** Label for ETA, e.g. "~8 min" */
  etaLabel?: string;
  /** Label for arrival time, e.g. "Llegas ~3:45pm" */
  arrivalLabel?: string;
  /** Says that the figures count the stops still pending, e.g. "Con la parada incluida" */
  stopsLabel?: string;
}

// TG-103: the brand orange, not sky blue (#0EA5E9, off the palette). Against the
// track it reads at 2.7:1 in light (the blue was 2.2:1) and 3.1:1 in dark; the
// percentage next to the bar says the same in text.
const FILL_COLOR = colors.brand.orange;
const TRACK_COLOR = '#E5E7EB';
const TEXT_PRIMARY = '#1F2937';
const TEXT_SECONDARY = '#6B7280';

/**
 * Uber-style horizontal trip progress bar.
 * Displays animated progress, distance remaining, ETA, and arrival time.
 */
export function TripProgressBar({
  progressPercent,
  distanceRemainingKm,
  etaMinutes,
  arrivalTime,
  isCalculating = false,
  distanceLabel: distanceLabelProp,
  etaLabel: etaLabelProp,
  arrivalLabel: arrivalLabelProp,
  stopsLabel,
}: TripProgressBarProps) {
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const trackColor = isDark ? '#374151' : TRACK_COLOR;
  const textPrimary = isDark ? '#F9FAFB' : TEXT_PRIMARY;
  const textSecondary = isDark ? '#9CA3AF' : TEXT_SECONDARY;

  // Clamp progress between 0 and 100
  const clampedProgress = Math.max(0, Math.min(100, progressPercent));

  // Animated value for smooth progress bar width transitions
  const progressAnim = useRef(new Animated.Value(clampedProgress)).current;
  // Animated value for calculating pulse opacity
  const pulseAnim = useRef(new Animated.Value(1)).current;

  // Animate progress bar width with spring physics
  useEffect(() => {
    Animated.spring(progressAnim, {
      toValue: clampedProgress,
      tension: 40,
      friction: 12,
      useNativeDriver: false, // width percentage requires layout, cannot use native driver
    }).start();
  }, [clampedProgress, progressAnim]);

  // Pulse animation when calculating
  useEffect(() => {
    if (isCalculating) {
      const animation = Animated.loop(
        Animated.sequence([
          Animated.timing(pulseAnim, {
            toValue: 0.4,
            duration: 800,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: false,
          }),
          Animated.timing(pulseAnim, {
            toValue: 1,
            duration: 800,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: false,
          }),
        ]),
      );
      animation.start();
      return () => animation.stop();
    } else {
      pulseAnim.setValue(1);
    }
  }, [isCalculating, pulseAnim]);

  // Interpolate progress 0-100 into "0%" - "100%" string
  const widthInterpolation = progressAnim.interpolate({
    inputRange: [0, 100],
    outputRange: ['0%', '100%'],
    extrapolate: 'clamp',
  });

  const distanceLabel = distanceLabelProp ?? `${distanceRemainingKm} km`;
  const etaLabel = etaLabelProp ?? (etaMinutes != null ? `~${etaMinutes} min` : null);
  const arrivalLabel = arrivalLabelProp ?? (arrivalTime != null ? `~${arrivalTime}` : null);

  return (
    <View
      style={styles.container}
      accessible
      accessibilityRole="progressbar"
      accessibilityValue={{
        min: 0,
        max: 100,
        now: clampedProgress,
      }}
    >
      {/* Row 1: progress bar + percentage */}
      <View style={styles.barRow}>
        <View style={[styles.track, { backgroundColor: trackColor }]}>
          <Animated.View
            style={[
              styles.fill,
              {
                width: widthInterpolation,
                opacity: pulseAnim,
              },
            ]}
          />
        </View>
        <Text style={[styles.percentText, { color: textPrimary }]}>
          {Math.round(clampedProgress)}%
        </Text>
      </View>

      {/* Row 2: distance remaining + ETA */}
      <View style={styles.infoRow}>
        <Text style={[styles.distanceText, { color: textSecondary }]}>{distanceLabel}</Text>
        {etaLabel != null && (
          <Text style={[styles.etaText, { color: textPrimary }]}>{etaLabel}</Text>
        )}
      </View>

      {/* Row 3: the stops counted, and the arrival time, right-aligned */}
      {(stopsLabel != null || arrivalLabel != null) && (
        <View style={styles.arrivalRow}>
          {stopsLabel != null && (
            <Text style={[styles.arrivalText, styles.stopsText, { color: textSecondary }]}>{stopsLabel}</Text>
          )}
          {arrivalLabel != null && (
            <Text style={[styles.arrivalText, { color: textSecondary }]}>{arrivalLabel}</Text>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    minHeight: 44,
    paddingVertical: 8,
    paddingHorizontal: 16,
  },
  barRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  track: {
    flex: 1,
    height: 6,
    borderRadius: 3,
    backgroundColor: TRACK_COLOR,
    overflow: 'hidden',
  },
  fill: {
    height: 6,
    borderRadius: 3,
    backgroundColor: FILL_COLOR,
  },
  percentText: {
    marginLeft: 10,
    fontSize: 14,
    fontWeight: '700',
    color: TEXT_PRIMARY,
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 6,
  },
  distanceText: {
    fontSize: 13,
    fontWeight: '400',
    color: TEXT_SECONDARY,
  },
  etaText: {
    fontSize: 13,
    fontWeight: '600',
    color: TEXT_PRIMARY,
  },
  arrivalRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    columnGap: 12,
    marginTop: 2,
  },
  stopsText: {
    marginRight: 'auto',
  },
  arrivalText: {
    fontSize: 12,
    fontWeight: '400',
    color: TEXT_SECONDARY,
  },
});
