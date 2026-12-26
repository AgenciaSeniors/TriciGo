import React from 'react';
import { View } from 'react-native';
import { useColorScheme } from 'nativewind';
import { colors } from '@tricigo/theme';
import { Text } from './Text';

export interface RouteSummaryProps {
  pickupAddress: string;
  dropoffAddress: string;
  pickupLabel?: string;
  dropoffLabel?: string;
  /** Intermediate waypoints between pickup and dropoff */
  waypoints?: Array<{ address: string; label?: string }>;
  /** Rider's note for the driver at each endpoint (00578). */
  pickupNote?: string | null;
  dropoffNote?: string | null;
  compact?: boolean;
  className?: string;
}

export function RouteSummary({
  pickupAddress,
  dropoffAddress,
  pickupLabel,
  dropoffLabel,
  waypoints = [],
  pickupNote,
  dropoffNote,
  compact = false,
  className,
}: RouteSummaryProps) {
  // The standard orange only reaches 3.33:1 on a white card.
  const { colorScheme } = useColorScheme();
  const accentStyle = { color: colorScheme === 'dark' ? colors.brand.orange : colors.link.onLight };

  // The grouped label replaces the child text for screen readers.
  const rowLabel = (address: string, title?: string, note?: string | null) =>
    [compact ? undefined : title, address, note].filter(part => part?.trim()).join(', ');
  const a11yLabel = [
    rowLabel(pickupAddress, pickupLabel, pickupNote),
    ...waypoints.map((wp) => rowLabel(wp.address, wp.label)),
    rowLabel(dropoffAddress, dropoffLabel, dropoffNote),
  ].join(' → ');

  return (
    <View
      accessible
      accessibilityRole="summary"
      accessibilityLabel={a11yLabel}
      className={className ?? ''}
    >
      {/* Pickup */}
      <View className="flex-row items-start">
        <View className="items-center mr-3 pt-1">
          {/* The colours of the pins on the map: green and red are no colours of the brand (TG-8). */}
          <View testID="route-pickup-dot" className="w-3 h-3 rounded-full bg-neutral-950 dark:bg-white" />
          <View className="w-0.5 h-5 bg-neutral-300 dark:bg-cuban-dark-dusk my-0.5" style={{ borderStyle: 'dashed' }} />
        </View>
        <View className="flex-1">
          {pickupLabel && !compact && (
            <Text variant="caption" color="secondary">{pickupLabel}</Text>
          )}
          <Text variant="bodySmall" numberOfLines={1}>{pickupAddress}</Text>
          {pickupNote ? (
            <Text variant="caption" style={accentStyle} numberOfLines={2}>{pickupNote}</Text>
          ) : null}
          {waypoints.length === 0 && <View className={compact ? 'h-2' : 'h-3'} />}
        </View>
      </View>

      {/* Waypoints */}
      {waypoints.map((wp, index) => (
        <View key={`wp-${index}`} className="flex-row items-start">
          <View className="items-center mr-3 pt-1">
            <View className="w-2.5 h-2.5 rounded-full bg-primary-400 ml-[1px]" />
            <View className="w-0.5 h-5 bg-neutral-300 dark:bg-cuban-dark-dusk my-0.5 ml-[1px]" />
          </View>
          <View className="flex-1">
            {wp.label && !compact && (
              <Text variant="caption" style={accentStyle}>{wp.label}</Text>
            )}
            <Text variant="bodySmall" numberOfLines={1}>{wp.address}</Text>
          </View>
        </View>
      ))}

      {/* Dropoff */}
      <View className="flex-row items-start">
        <View className="items-center mr-3 pt-1">
          <View testID="route-dropoff-dot" className="w-3 h-3 rounded-full bg-primary-500" />
        </View>
        <View className="flex-1">
          {dropoffLabel && !compact && (
            <Text variant="caption" color="secondary">{dropoffLabel}</Text>
          )}
          <Text variant="bodySmall" numberOfLines={1}>{dropoffAddress}</Text>
          {dropoffNote ? (
            <Text variant="caption" style={accentStyle} numberOfLines={2}>{dropoffNote}</Text>
          ) : null}
        </View>
      </View>
    </View>
  );
}
