import React, { useEffect, useRef } from 'react';
import { Pressable, Animated, StyleSheet, Image, View } from 'react-native';
import { Text } from '@tricigo/ui/Text';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from '@tricigo/i18n';
import { useReducedMotion } from '@tricigo/ui/hooks/useReducedMotion';
import { colors } from '@tricigo/theme';
import { MAP_THEME } from '@tricigo/utils';
import { getDestinationApproachingMessage, getDriverApproachingBannerMessage } from '@/hooks/useProximityAlert';
import { useThemeStore } from '@/stores/theme.store';
import { vehicleSelectionImages } from '@/utils/vehicleImages';

interface ProximityBannerProps {
  /** Type of proximity alert */
  type: 'pickup' | 'dropoff';
  /** Driver name (only used for pickup type) */
  driverName?: string | null;
  /** A delivery: the dropoff banner talks about the package (QA R9-05). */
  isDelivery?: boolean;
  /** Current ETA in minutes, from the same source as the rest of the screen. Null: no chip (TG-107). */
  etaMinutes: number | null;
  /** The ride's service type: the pickup banner shows that vehicle, not always a car (TG-71). */
  serviceType?: string | null;
  /** Called when banner is dismissed (tap or auto) */
  onDismiss: () => void;
  /** Its height once it is laid out: two lines, or bigger letters, take more of the map. */
  onHeight?: (height: number) => void;
}

/** It covers part of the map: the same words are in the panel below, at any size. */
const BANNER_FONT_SCALE = 1.3;

const ICONS = {
  pickup: 'car-outline' as const,
  dropoff: 'location-outline' as const,
};

/** What the banner takes of the map's bottom edge, with its margins, until it is laid out. */
export const PROXIMITY_BANNER_HEIGHT = 98;

/**
 * Animated proximity banner, on the bottom edge of the map it is rendered in.
 * Shows when driver is ~2 minutes from pickup or destination.
 *
 * Over the top of the screen it covered SOS for the ~15 s it is up, and a tap
 * there closed the banner (TG-150). The map keeps the driver clear of it.
 *
 * TG-8: the inverse of the map, like the minutes over the vehicle. It was sky blue and violet,
 * which the brand does not have, with white letters at 2.8:1.
 */
export function ProximityBanner({ type, driverName, etaMinutes, onDismiss, isDelivery = false, serviceType = null, onHeight }: ProximityBannerProps) {
  const { t } = useTranslation('rider');
  const reducedMotion = useReducedMotion();
  const { disc: paper, dot: ink, rim } = MAP_THEME[useThemeStore((s) => s.resolvedScheme) === 'dark' ? 'dark' : 'light'].pickup;
  const slideAnim = useRef(new Animated.Value(60)).current;
  const opacityAnim = useRef(new Animated.Value(0)).current;
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  useEffect(() => {
    // Slide up + fade in; with "reduce motion", only the fade.
    if (reducedMotion) slideAnim.setValue(0);
    Animated.parallel([
      ...(reducedMotion ? [] : [Animated.spring(slideAnim, {
        toValue: 0,
        tension: 65,
        friction: 8,
        useNativeDriver: true,
      })]),
      Animated.timing(opacityAnim, {
        toValue: 1,
        duration: 250,
        useNativeDriver: true,
      }),
    ]).start();
  }, [slideAnim, opacityAnim, reducedMotion]);

  const handleDismiss = () => {
    Animated.timing(opacityAnim, {
      toValue: 0,
      duration: reducedMotion ? 0 : 200,
      useNativeDriver: true,
    }).start(() => onDismissRef.current());
  };

  const dropoffMessage = getDestinationApproachingMessage(isDelivery);
  const title = type === 'pickup'
    ? t('ride.driver_approaching_title', { defaultValue: 'Conductor cerca' })
    : t(dropoffMessage.title, { defaultValue: 'Arriving at destination' });

  // No minutes in the body: the badge carries the one live figure (TG-71).
  const pickupMessage = getDriverApproachingBannerMessage(driverName);
  const body = type === 'pickup'
    ? t(pickupMessage.key, pickupMessage.options)
    : t(dropoffMessage.bannerBody, { defaultValue: "You're almost at your destination" });

  const icon = ICONS[type];
  // Own keys only: a plain lookup would hand back Object.prototype members.
  const vehicleImage = type === 'pickup' && serviceType
    && Object.prototype.hasOwnProperty.call(vehicleSelectionImages, serviceType)
    ? vehicleSelectionImages[serviceType as keyof typeof vehicleSelectionImages]
    : undefined;

  return (
    <Pressable
      onPress={handleDismiss}
      onLayout={onHeight && ((e) => onHeight(e.nativeEvent.layout.height))}
      style={styles.wrapper}
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
    >
      <Animated.View
        style={[
          styles.banner,
          {
            backgroundColor: paper,
            borderColor: rim,
            opacity: opacityAnim,
            transform: [{ translateY: slideAnim }],
          },
        ]}
      >
        {vehicleImage ? (
          <View style={[styles.icon, styles.vehicleCircle]}>
            <Image
              source={vehicleImage}
              style={styles.vehicleImage}
              resizeMode="contain"
              testID={`proximity-banner-vehicle-${serviceType}`}
            />
          </View>
        ) : (
          <Ionicons name={icon} size={22} color={ink} style={styles.icon} />
        )}
        <Animated.View style={styles.textContainer}>
          <Text variant="label" maxFontSizeMultiplier={BANNER_FONT_SCALE} style={{ color: ink, fontWeight: '700' }}>{title}</Text>
          <Text variant="caption" maxFontSizeMultiplier={BANNER_FONT_SCALE} style={{ color: ink }} numberOfLines={2}>{body}</Text>
        </Animated.View>
        {/* TG-107: no made-up "~2 min" when the screen has no figure (stale position, no route). */}
        {etaMinutes != null && (
          <Text variant="label" maxFontSizeMultiplier={BANNER_FONT_SCALE} style={[styles.etaBadge, { color: ink }]}>{etaMinutes === 0 ? '< 1 min' : `~${etaMinutes} min`}</Text>
        )}
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    zIndex: 99,
    padding: 10,
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 12,
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 8,
  },
  icon: {
    marginRight: 12,
  },
  vehicleCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.brand.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  vehicleImage: {
    width: 28,
    height: 28,
  },
  textContainer: {
    flex: 1,
  },
  etaBadge: {
    fontWeight: '800',
    marginLeft: 12,
  },
});
