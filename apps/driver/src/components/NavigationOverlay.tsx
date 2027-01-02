import React from 'react';
import { View, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '@tricigo/ui/Text';
import { colors } from '@tricigo/theme';
import { useTranslation } from '@tricigo/i18n';
import { formatDistance, legMinutes } from '@tricigo/utils';
import type { LegProgress, NavigationStep, TripLeg } from '@tricigo/utils';
import type { VehicleRouteNotice } from '@tricigo/types';
import { getManeuverIcon, getManeuverLabel } from '@/hooks/useInAppNavigation';

interface NavigationOverlayProps {
  currentStep: NavigationStep | null;
  nextStep: NavigationStep | null;
  /**
   * What is left of the leg, measured along the route from the driver's position
   * (TG-78). The sheet's title shows this same measurement.
   */
  progress: LegProgress | null;
  /** What is left to the next maneuver along the route; null when unknown. */
  nextManeuverDistance_m: number | null;
  /** The leg this navigation guides: names its final arrival. */
  leg: TripLeg | null;
  /** The ride's vehicle may not use all of the car's route (TG-89). */
  vehicleRoute?: VehicleRouteNotice | null;
  isRerouting: boolean;
  /** The route is of the stops, or the vehicle, of before: the new one is on its way (TG-89). */
  isStale?: boolean;
  onStop: () => void;
  /** TTS voice-guidance toggle state (N1 from ride-flow review). */
  voiceEnabled?: boolean;
  onToggleVoice?: () => void;
}

// Every text here sets its color inline. `Text` carries a default dark class, and
// NativeWind applies a plugin's classes in alphabetical order, not in the order
// written: `text-neutral-300` or `text-error` lose to it and render dark on this
// dark strip (TG-78, TG-101). An inline style wins over any class.
const TEXT = {
  maneuver: colors.brand.white,
  stepDistance: colors.neutral[300],
  remaining: colors.brand.white,
  next: colors.neutral[300],
  rerouting: colors.neutral[300],
  /** A warning, not guidance: it has to stand out from the grey lines around it. */
  notForVehicle: colors.warning.DEFAULT,
  /** On the red tint of the exit pill: error.DEFAULT is 3.2:1 there, error.light passes 4.5:1. */
  stop: colors.error.light,
} as const;

const TOUCH = { minWidth: 44, height: 44, alignItems: 'center', justifyContent: 'center' } as const;

function NavigationOverlayInner({
  currentStep,
  nextStep,
  progress,
  nextManeuverDistance_m,
  leg,
  vehicleRoute,
  isRerouting,
  isStale = false,
  onStop,
  voiceEnabled,
  onToggleVoice,
}: NavigationOverlayProps) {
  const { t } = useTranslation('driver');

  // TG-89: no maneuver to show, the warning says why. The bar stays, with what is left and the way out.
  const forbidden = vehicleRoute?.status === 'unavoidable';
  if (!currentStep && !forbidden && !isStale) return null;

  const tt = t as (key: string, opts?: Record<string, unknown>) => string;

  const recalculating = t('nav.rerouting', { defaultValue: 'Recalculando...' });
  let icon = isStale ? 'sync' : 'navigate-outline';
  let label = isStale ? recalculating : currentStep?.name ?? '';
  if (currentStep && !isStale) {
    try {
      icon = getManeuverIcon(currentStep.maneuver_type, currentStep.maneuver_modifier) ?? icon;
      label = getManeuverLabel(
        currentStep.maneuver_type,
        currentStep.maneuver_modifier,
        currentStep.name,
        tt,
        currentStep.maneuver_exit,
        { leg, waypointIndex: currentStep.waypoint_index },
      ) ?? label;
    } catch { /* the name of the street */ }
  }

  // BUG-238: compact 2-line nav overlay (was 4 stacked sections ~200pt
  // dominating the bottom sheet). Now ~80pt: line 1 = current maneuver +
  // distance + total km, line 2 = next step + voice + exit. Frees up
  // ~120pt for the map. Inspired by Waze/Google Maps in-app nav strip.
  const nextStepLabel = nextStep && !forbidden && !isStale
    ? getManeuverLabel(
        nextStep.maneuver_type,
        nextStep.maneuver_modifier,
        nextStep.name,
        tt,
        nextStep.maneuver_exit,
        { leg, waypointIndex: nextStep.waypoint_index },
      )
    : null;

  // What is left of this step, live. On the last step the right side already
  // says the same distance, so it is not repeated.
  const stepDistance = nextStepLabel && nextManeuverDistance_m != null && nextManeuverDistance_m > 0
    ? formatDistance(nextManeuverDistance_m)
    : null;
  const remaining = progress
    ? t('nav.remaining', {
        minutes: legMinutes(progress.durationS),
        distance: formatDistance(progress.distanceM),
        defaultValue: '~{{minutes}} min · {{distance}}',
      })
    : null;

  // BUG-238 fix: removed `absolute top-0` positioning. The overlay was
  // anchoring to the bottom sheet's content area (its nearest positioned
  // ancestor) and stacking ON TOP of the action button. Now it renders
  // inline in normal flow — the parent decides where to place it.
  return (
    <View className="mb-2" testID="nav-banner">
      <View className="bg-cuban-dark-elev1/95 rounded-2xl overflow-hidden shadow-xl">
        {/* Line 1: current maneuver (or why there is none) + what is left of it + what is left of the leg */}
        <View className="flex-row items-center px-3 py-2.5 gap-3">
          {/* The arrow is what is looked for in one glance: black on white, 18.9:1. */}
          {forbidden ? <Ionicons name="warning" size={20} color={TEXT.notForVehicle} /> : <View className="w-9 h-9 rounded-lg items-center justify-center" style={{ backgroundColor: colors.brand.white }} testID="nav-maneuver">
            <Ionicons name={icon as any} size={20} color={colors.brand.black} />
          </View>}
          <View className="flex-1 flex-row items-baseline gap-2" testID={forbidden ? 'nav-vehicle-route' : undefined}>
            {forbidden ? (
              <Text className="text-sm font-bold flex-shrink" style={{ color: TEXT.notForVehicle }}>
                {t('nav.not_for_vehicle', { place: vehicleRoute.place })}
              </Text>
            ) : (
              <Text className="text-sm font-bold flex-shrink" style={{ color: TEXT.maneuver }} numberOfLines={1}>
                {label}
              </Text>
            )}
            {stepDistance && (
              <Text className="text-xs" style={{ color: TEXT.stepDistance }} testID="nav-step-distance">
                {stepDistance}
              </Text>
            )}
          </View>
          {remaining && (
            <View className="flex-row items-center gap-2">
              <Text className="text-xs font-semibold" style={{ color: TEXT.remaining }} testID="nav-remaining">
                {remaining}
              </Text>
            </View>
          )}
        </View>

        {/* TG-89: the route leaves out what this vehicle may not use. */}
        {vehicleRoute?.status === 'avoided' && (
          <View className="flex-row items-center px-3 pb-2 gap-2" testID="nav-vehicle-route">
            <Ionicons name="checkmark-circle" size={14} color={TEXT.next} />
            <Text className="text-xs flex-1" style={{ color: TEXT.next }}>
              {t('nav.avoids', { place: vehicleRoute.place })}
            </Text>
          </View>
        )}

        {/* Line 2: next step + voice + exit (only when next step exists) */}
        {(nextStepLabel || isRerouting || onToggleVoice || forbidden || isStale) && (
          <View className="flex-row items-center px-3 bg-cuban-dark-elev2 gap-2">
            {nextStepLabel && (
              <>
                <Ionicons
                  name={getManeuverIcon(nextStep!.maneuver_type, nextStep!.maneuver_modifier) as any}
                  size={12}
                  color={TEXT.next}
                />
                {/* Two lines fit in the height of the buttons beside it, so nothing moves. */}
                <Text className="text-xs flex-1" style={{ color: TEXT.next }} numberOfLines={2}>
                  {t('nav.then', { defaultValue: 'Luego:' })} {nextStepLabel}
                </Text>
              </>
            )}
            {isRerouting && !isStale && (
              <Text className="text-xs flex-1" style={{ color: TEXT.rerouting }} numberOfLines={1}>
                {recalculating}
              </Text>
            )}
            {onToggleVoice && (
              <Pressable
                onPress={onToggleVoice}
                style={TOUCH}
                accessibilityRole="button"
                accessibilityLabel={voiceEnabled ? t('nav.voice_off') : t('nav.voice_on')}
              >
                <Ionicons
                  name={voiceEnabled ? 'volume-high' : 'volume-mute'}
                  size={18}
                  color={voiceEnabled ? colors.brand.white : colors.neutral[400]}
                />
              </Pressable>
            )}
            <Pressable
              onPress={onStop}
              style={TOUCH}
              accessibilityRole="button"
              accessibilityLabel={t('nav.stop', { defaultValue: 'Detener navegación' })}
            >
              <View className="px-2.5 py-1 rounded-full bg-error/20">
                <Text className="text-xs font-bold" style={{ color: TEXT.stop }}>
                  {t('nav.stop_short', { defaultValue: 'Salir' })}
                </Text>
              </View>
            </Pressable>
          </View>
        )}
      </View>
    </View>
  );
}

export const NavigationOverlay = React.memo(NavigationOverlayInner);
