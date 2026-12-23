import React, { useEffect, useRef } from 'react';
import { View, Animated, ViewStyle } from 'react-native';
import { useColorScheme } from 'nativewind';
import { colors } from '@tricigo/theme';
import { Motion, useMotionLevel } from './motion';

interface SkeletonProps {
  width?: number | string;
  height?: number;
  borderRadius?: number;
  className?: string;
  style?: ViewStyle;
}

/**
 * Animated skeleton placeholder for loading states.
 * Smooth pulse animation between low and high opacity; a still block at the
 * basic motion level.
 */
export function Skeleton({
  width = '100%',
  height = 16,
  borderRadius = 8,
  className,
  style,
}: SkeletonProps) {
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const opacity = useRef(new Animated.Value(0.4)).current;
  const still = useMotionLevel() === 'basic';

  useEffect(() => {
    if (still) {
      opacity.setValue(0.6);
      return;
    }
    const anim = Motion.loop(
      Animated.sequence([
        Motion.timing(opacity, { toValue: 0.8, duration: 900, useNativeDriver: true }),
        Motion.timing(opacity, { toValue: 0.4, duration: 900, useNativeDriver: true }),
      ]),
    );
    anim.start();
    return () => anim.stop();
  }, [opacity, still]);

  return (
    <Animated.View
      className={className}
      style={[
        {
          width: width as any,
          height,
          borderRadius,
          backgroundColor: isDark ? colors.neutral[800] : '#E2E8F0',
          opacity,
        },
        style,
      ]}
    />
  );
}

/** Skeleton for a card with title + 2-3 lines */
export function SkeletonCard({ lines = 3 }: { lines?: number }) {
  return (
    <View className="bg-neutral-100 dark:bg-cuban-dark-elev1 rounded-xl p-4 mb-3">
      <Skeleton width="40%" height={14} className="mb-3" />
      {Array.from({ length: lines }).map((_, i) => (
        <Skeleton key={i} width={i === lines - 1 ? '60%' : '100%'} height={12} className="mb-2" />
      ))}
    </View>
  );
}

/** Skeleton for a list item (icon + text + value) */
export function SkeletonListItem() {
  return (
    <View className="flex-row items-center py-3 border-b border-neutral-100 dark:border-neutral-800">
      <Skeleton width={40} height={40} borderRadius={20} />
      <View className="flex-1 ml-3">
        <Skeleton width="70%" height={14} className="mb-1" />
        <Skeleton width="40%" height={10} />
      </View>
      <Skeleton width={60} height={14} />
    </View>
  );
}

/** Skeleton for balance badge */
export function SkeletonBalance() {
  return (
    <View className="bg-primary-50 dark:bg-cuban-dark-elev1 rounded-2xl p-5 mb-6">
      <Skeleton width="30%" height={12} className="mb-2" />
      <Skeleton width="50%" height={28} className="mb-1" />
      <Skeleton width="35%" height={10} />
    </View>
  );
}
