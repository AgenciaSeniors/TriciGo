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
  remaining: colors.primary[400],
  next: colors.neutral[400],
  rerouting: colors.warning.DEFAULT,
  /** On the red tint of the exit pill: error.DEFAULT is 3.2:1 there, error.light passes 4.5:1. */
  stop: colors.error.light,
} as const;

function NavigationOverlayInner({
  currentStep,
  nextStep,
  progress,
  nextManeuverDistance_m,
  leg,
  vehicleRoute,
  isRerouting,
  onStop,
  voiceEnabled,
  onToggleVoice,
}: NavigationOverlayProps) {
  const { t } = useTranslation('driver');

  if (!currentStep) return null;

  const tt = t as (key: string, opts?: Record<string, unknown>) => string;

  let icon: string;
  let label: string;
  try {
    icon = getManeuverIcon(currentStep.maneuver_type, currentStep.maneuver_modifier) ?? 'navigate-outline';
    label = getManeuverLabel(
      currentStep.maneuver_type,
      currentStep.maneuver_modifier,
      currentStep.name,
      tt,
      currentStep.maneuver_exit,
      { leg, waypointIndex: currentStep.waypoint_index },
    ) ?? currentStep.name ?? '';
  } catch {
    icon = 'navigate-outline';
    label = currentStep.name ?? '';
  }

  // BUG-238: compact 2-line nav overlay (was 4 stacked sections ~200pt
  // dominating the bottom sheet). Now ~80pt: line 1 = current maneuver +
  // distance + total km, line 2 = next step + voice + exit. Frees up
  // ~120pt for the map. Inspired by Waze/Google Maps in-app nav strip.
  const nextStepLabel = nextStep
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
  const stepDistance = nextStep && nextManeuverDistance_m != null && nextManeuverDistance_m > 0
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
        {/* Line 1: current maneuver + what is left of it + what is left of the leg */}
        <View className="flex-row items-center px-3 py-2.5 gap-3">
          <View className="w-9 h-9 rounded-lg bg-primary-500 items-center justify-center">
            <Ionicons name={icon as any} size={20} color="white" />
          </View>
          <View className="flex-1 flex-row items-baseline gap-2">
            <Text className="text-sm font-bold flex-shrink" style={{ color: TEXT.maneuver }} numberOfLines={1}>
              {label}
            </Text>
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

        {/* TG-89: the route leaves out what this vehicle may not use, or could not. */}
        {vehicleRoute && (
          <View className="flex-row items-center px-3 pb-2 gap-2" testID="nav-vehicle-route">
            <Ionicons
              name={vehicleRoute.status === 'avoided' ? 'checkmark-circle' : 'warning'}
              size={14}
              color={vehicleRoute.status === 'avoided' ? TEXT.stepDistance : TEXT.rerouting}
            />
            <Text
              className="text-xs flex-1"
              style={{ color: vehicleRoute.status === 'avoided' ? TEXT.stepDistance : TEXT.rerouting }}
            >
              {vehicleRoute.status === 'avoided'
                ? t('nav.avoids', { place: vehicleRoute.place })
                : t('nav.not_for_vehicle', { place: vehicleRoute.place })}
            </Text>
          </View>
        )}

        {/* Line 2: next step + voice + exit (only when next step exists) */}
        {(nextStepLabel || isRerouting || onToggleVoice) && (
          <View className="flex-row items-center px-3 py-1.5 bg-cuban-dark-elev2 gap-2">
            {nextStepLabel && (
              <>
                <Ionicons
                  name={getManeuverIcon(nextStep!.maneuver_type, nextStep!.maneuver_modifier) as any}
                  size={12}
                  color={colors.neutral[400]}
                />
                <Text className="text-xs flex-1" style={{ color: TEXT.next }} numberOfLines={1}>
                  {t('nav.then', { defaultValue: 'Luego:' })} {nextStepLabel}
                </Text>
              </>
            )}
            {isRerouting && (
              <Text className="text-xs flex-1" style={{ color: TEXT.rerouting }} numberOfLines={1}>
                {t('nav.rerouting', { defaultValue: 'Recalculando...' })}
              </Text>
            )}
            {onToggleVoice && (
              <Pressable
                onPress={onToggleVoice}
                className="w-7 h-7 rounded-full items-center justify-center"
                accessibilityRole="button"
                accessibilityLabel={voiceEnabled ? t('nav.voice_off') : t('nav.voice_on')}
                hitSlop={8}
              >
                <Ionicons
                  name={voiceEnabled ? 'volume-high' : 'volume-mute'}
                  size={14}
                  color={voiceEnabled ? colors.primary[400] : colors.neutral[500]}
                />
              </Pressable>
            )}
            <Pressable
              onPress={onStop}
              className="px-2.5 py-1 rounded-full bg-error/20"
              accessibilityRole="button"
              accessibilityLabel={t('nav.stop', { defaultValue: 'Detener navegación' })}
              hitSlop={4}
            >
              <Text className="text-xs font-bold" style={{ color: TEXT.stop }}>
                {t('nav.stop_short', { defaultValue: 'Salir' })}
              </Text>
            </Pressable>
          </View>
        )}
      </View>
    </View>
  );
}

export const NavigationOverlay = React.memo(NavigationOverlayInner);
