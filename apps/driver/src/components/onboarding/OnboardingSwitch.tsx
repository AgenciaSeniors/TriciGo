import React from 'react';
import { Switch } from 'react-native';
import { midnightEmber } from '@tricigo/theme';

/**
 * TG-72: the onboarding switches had a white thumb on a navy track almost the
 * color of the card, so "off" looked like a blank pill and nobody could tell
 * its state. Off is now a gray thumb on a visible light track; on stays a
 * white thumb on brand orange.
 */
export const SWITCH_OFF_TRACK = midnightEmber.map.line.strong;
export const SWITCH_OFF_THUMB = midnightEmber.map.text.tertiary;
export const SWITCH_ON_TRACK = midnightEmber.accent[500];
export const SWITCH_ON_THUMB = midnightEmber.map.text.onAccent;

export function OnboardingSwitch({
  value,
  onValueChange,
  accessibilityLabel,
}: {
  value: boolean;
  onValueChange: (value: boolean) => void;
  accessibilityLabel: string;
}) {
  return (
    <Switch
      value={value}
      onValueChange={onValueChange}
      trackColor={{ false: SWITCH_OFF_TRACK, true: SWITCH_ON_TRACK }}
      ios_backgroundColor={SWITCH_OFF_TRACK}
      thumbColor={value ? SWITCH_ON_THUMB : SWITCH_OFF_THUMB}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
    />
  );
}
