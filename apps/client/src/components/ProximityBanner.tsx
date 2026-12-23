import React, { useEffect, useRef } from 'react';
import { Pressable, Animated, StyleSheet, Image, View } from 'react-native';
import { Text } from '@tricigo/ui/Text';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from '@tricigo/i18n';
import { getDestinationApproachingMessage, getDriverApproachingBannerMessage } from '@/hooks/useProximityAlert';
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
  /** TG8-04: the height it really takes of the map's bottom edge, margins included, each time it changes. */
  onHeight?: (height: number) => void;
  /** TG8-04: 'flow' draws it under the map, in the screen's flow, instead of over the map's bottom. */
  placement?: 'overlay' | 'flow';
}

const COLORS = {
  pickup: '#0EA5E9',  // sky-500
  dropoff: '#8B5CF6', // violet-500
};

const ICONS = {
  pickup: 'car-outline' as const,
  dropoff: 'location-outline' as const,
};

/** What the banner takes of the map's bottom edge, with its margins, until it is measured (onHeight). */
export const PROXIMITY_BANNER_HEIGHT = 90;

/**
 * Animated proximity banner, on the bottom edge of the map it is rendered in.
 * Shows when driver is ~2 minutes from pickup or destination.
 *
 * Over the top of the screen it covered SOS for the ~15 s it is up, and a tap
 * there closed the banner (TG-150). The driver is at the centre of the map.
 */
export function ProximityBanner({ type, driverName, etaMinutes, onDismiss, onHeight, isDelivery = false, serviceType = null, placement = 'overlay' }: ProximityBannerProps) {
  const { t } = useTranslation('rider');
  const slideAnim = useRef(new Animated.Value(60)).current;
  const opacityAnim = useRef(new Animated.Value(0)).current;
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  useEffect(() => {
    // Slide up + fade in
    Animated.parallel([
      Animated.spring(slideAnim, {
        toValue: 0,
        tension: 65,
        friction: 8,
        useNativeDriver: true,
      }),
      Animated.timing(opacityAnim, {
        toValue: 1,
        duration: 250,
        useNativeDriver: true,
      }),
    ]).start();
  }, [slideAnim, opacityAnim]);

  const handleDismiss = () => {
    Animated.timing(opacityAnim, {
      toValue: 0,
      duration: 200,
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

  const bgColor = COLORS[type];
  const icon = ICONS[type];
  // Own keys only: a plain lookup would hand back Object.prototype members.
  const vehicleImage = type === 'pickup' && serviceType
    && Object.prototype.hasOwnProperty.call(vehicleSelectionImages, serviceType)
    ? vehicleSelectionImages[serviceType as keyof typeof vehicleSelectionImages]
    : undefined;

  return (
    <Pressable
      onPress={handleDismiss}
      onLayout={onHeight ? (e) => onHeight(e.nativeEvent.layout.height) : undefined}
      style={placement === 'flow' ? styles.flowWrapper : styles.wrapper}
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
    >
      <Animated.View
        style={[
          styles.banner,
          {
            backgroundColor: bgColor,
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
          <Ionicons name={icon} size={22} color="#fff" style={styles.icon} />
        )}
        <Animated.View style={styles.textContainer}>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.body} numberOfLines={1}>{body}</Text>
        </Animated.View>
        {/* TG-107: no made-up "~2 min" when the screen has no figure (stale position, no route). */}
        {etaMinutes != null && (
          <Text style={styles.etaBadge}>{etaMinutes === 0 ? '< 1 min' : `~${etaMinutes} min`}</Text>
        )}
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flowWrapper: {
    padding: 10,
  },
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
    paddingHorizontal: 16,
    paddingVertical: 14,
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
    backgroundColor: '#fff',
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
  title: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '700',
  },
  body: {
    color: 'rgba(255,255,255,0.85)',
    fontSize: 12,
    marginTop: 1,
  },
  etaBadge: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '800',
    backgroundColor: 'rgba(0,0,0,0.2)',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
    overflow: 'hidden',
    marginLeft: 8,
  },
});
