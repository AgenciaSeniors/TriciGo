import React, { useCallback, useState } from 'react';
import { StatusBar } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MAP_THEME, type MapThemeName } from '@tricigo/utils';
import { useHeldStatusBarIcons } from '@tricigo/ui/statusBarIcons';

/** The gap over the floating header, and from there until the map is whole again. */
const GAP = 8;
const FADE = 24;

/**
 * The clock and the battery over the map: dark on the light one, light on the dark one, with the
 * map's own land under them. Street names ran under the time while driving. The colour of the
 * icons only while the screen is in front: the tabs stay mounted, and the last one that says a
 * colour wins, so coming back from a white page left dark icons on the dark map. A notice with its
 * own band behind the clock chooses them while it is up, as in `Screen`.
 */
export function MapStatusBar({ theme }: { theme: MapThemeName }) {
  const { top } = useSafeAreaInsets();
  const [focused, setFocused] = useState(false);
  useFocusEffect(useCallback(() => {
    setFocused(true);
    return () => setFocused(false);
  }, []));
  const heldIcons = useHeldStatusBarIcons();
  const { land } = MAP_THEME[theme].base;
  const solid = top + GAP;
  const height = solid + FADE;
  return (
    <>
      {focused && <StatusBar barStyle={heldIcons ?? (theme === 'dark' ? 'light-content' : 'dark-content')} />}
      <LinearGradient
        pointerEvents="none"
        colors={[land, land, `${land}00`]}
        locations={[0, solid / height, 1]}
        style={{ position: 'absolute', top: 0, left: 0, right: 0, height }}
      />
    </>
  );
}
