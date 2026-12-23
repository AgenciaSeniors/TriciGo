import React, { useCallback, useState } from 'react';
import { StatusBar } from 'react-native';
import { useFocusEffect } from 'expo-router';
import type { MapThemeName } from '@tricigo/utils';

/**
 * The clock and the battery over the map: dark on the light one, light on the dark one. Only
 * while the screen is in front. The tabs stay mounted, and the last one that says a colour wins:
 * coming back from a white page left dark icons on the dark map.
 */
export function MapStatusBar({ theme }: { theme: MapThemeName }) {
  const [focused, setFocused] = useState(false);
  useFocusEffect(useCallback(() => {
    setFocused(true);
    return () => setFocused(false);
  }, []));
  return focused ? <StatusBar barStyle={theme === 'dark' ? 'light-content' : 'dark-content'} /> : null;
}
