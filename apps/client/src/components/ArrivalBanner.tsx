import React, { useEffect, useRef } from 'react';
import { Pressable, Animated, StyleSheet } from 'react-native';
import { Motion } from '@tricigo/ui/motion';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@tricigo/ui/Text';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from '@tricigo/i18n';
import { destinationArrivalBodyKey, destinationArrivalTitleKey } from '@/lib/arrivalCopy';
import { colors } from '@tricigo/theme';

interface ArrivalBannerProps {
  /** Type of arrival event */
  type: 'pickup_arrival' | 'destination_arrival';
  /** Driver name (only used for pickup_arrival type) */
  driverName?: string | null;
  /** A delivery: the destination banner talks about the package (QA R9-05). */
  isDelivery?: boolean;
  /** The driver marked the arrival away from the destination pin: no "Llegaste" (TG-107). */
  farFromPin?: boolean;
  /** Vehicle description, e.g. "Honda Wave Azul · ABC-123" (only used for pickup_arrival type) */
  vehicleDescription?: string | null;
  /** Called when banner is dismissed (tap or auto) */
  onDismiss: () => void;
}

// TG-103: one brand surface for both arrivals, the same as the toasts: Trici
// Black with a Go Orange leading bar and icon. The sky blue (pickup) and green
// (destination) it had were off the brand palette, and white text on them read at
// 2.4-3.3:1. The two arrivals are told apart by their icon (a car, a check) and
// their title. On #111111 the title reads at 18.9:1, the body at 13.7:1 and the
// icon at 5.7:1; the orange bar is the edge on the dark map (5.8:1).
const BANNER_COLORS = {
  surface: colors.brand.black,
  accent: colors.brand.orange,
  title: colors.brand.white,
};

const ICONS = {
  pickup_arrival: 'car-outline' as const,
  destination_arrival: 'checkmark-circle-outline' as const,
};

/** Auto-dismiss timeout in milliseconds */
const AUTO_DISMISS_MS = 10_000;

/**
 * Animated arrival banner that slides in from the top.
 * Shows when the driver arrives at pickup or the rider reaches the destination.
 */
export function ArrivalBanner({ type, driverName, vehicleDescription, onDismiss, isDelivery = false, farFromPin = false }: ArrivalBannerProps) {
  const { t } = useTranslation('rider');
  const insets = useSafeAreaInsets();
  const slideAnim = useRef(new Animated.Value(-100)).current;
  const opacityAnim = useRef(new Animated.Value(0)).current;
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  useEffect(() => {
    // Slide in + fade in
    Animated.parallel([
      Motion.spring(slideAnim, {
        toValue: 0,
        tension: 65,
        friction: 8,
        useNativeDriver: true,
      }),
      Motion.timing(opacityAnim, {
        toValue: 1,
        duration: 250,
        useNativeDriver: true,
      }),
    ]).start();

    // Auto-dismiss after 10 seconds
    const timer = setTimeout(() => {
      handleDismiss();
    }, AUTO_DISMISS_MS);

    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slideAnim, opacityAnim]);

  const handleDismiss = () => {
    Motion.timing(opacityAnim, {
      toValue: 0,
      duration: 200,
      useNativeDriver: true,
    }).start(() => onDismissRef.current());
  };

  const title = type === 'pickup_arrival'
    ? t('ride.pickup_arrival_title', { defaultValue: 'Tu conductor ha llegado' })
    : t(destinationArrivalTitleKey(isDelivery, farFromPin), { defaultValue: "You've arrived" });

  const body = type === 'pickup_arrival'
    ? t('ride.pickup_arrival_body', {
        name: driverName ?? '',
        vehicle: vehicleDescription ?? '',
        defaultValue: '{{name}} te espera en {{vehicle}}',
      })
    : (() => {
        const key = destinationArrivalBodyKey(isDelivery, farFromPin);
        return key ? t(key) : '';
      })();

  const icon = ICONS[type];

  return (
    <Pressable
      onPress={handleDismiss}
      style={[styles.wrapper, { paddingTop: insets.top + 8 }]}
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
    >
      <Animated.View
        style={[
          styles.banner,
          {
            backgroundColor: BANNER_COLORS.surface,
            opacity: opacityAnim,
            transform: [{ translateY: slideAnim }],
          },
        ]}
      >
        <Ionicons name={icon} size={22} color={BANNER_COLORS.accent} style={styles.icon} />
        <Animated.View style={styles.textContainer}>
          <Text style={styles.title}>{title}</Text>
          {body !== '' && (
            <Text style={styles.body} numberOfLines={farFromPin ? 3 : 1}>{body}</Text>
          )}
        </Animated.View>
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 99,
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 14,
    // The 4 px bar takes 4 px of the left padding, so the icon and the text stay
    // where they were.
    borderLeftWidth: 4,
    borderLeftColor: BANNER_COLORS.accent,
    paddingLeft: 12,
    paddingRight: 16,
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
  textContainer: {
    flex: 1,
  },
  title: {
    color: BANNER_COLORS.title,
    fontSize: 15,
    fontWeight: '700',
  },
  body: {
    color: 'rgba(255,255,255,0.85)',
    fontSize: 12,
    marginTop: 1,
  },
});
