import React from 'react';
import { Tabs } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, cubanDark, darkColors } from '@tricigo/theme';
import { useTranslation } from '@tricigo/i18n';
import { useThemeStore } from '@/stores/theme.store';
import { useRideStore } from '@/stores/ride.store';
import { triggerSelection } from '@tricigo/utils';
import { tabBarHeight, tabBarHidden } from '@/lib/tabBar';

export default function TabLayout() {
  const { t } = useTranslation('rider');
  const resolvedScheme = useThemeStore((s) => s.resolvedScheme);
  const isDark = resolvedScheme === 'dark';
  const insets = useSafeAreaInsets();
  // BUG-235: hide tabs during active ride so the customer focuses on the
  // map + driver tracking. Tabs aren't useful mid-trip.
  // TG-106: and on the home tab while booking (tabBarHidden).
  const flowStep = useRideStore((s) => s.flowStep);

  return (
    <Tabs
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarActiveTintColor: colors.brand.orange,
        tabBarInactiveTintColor: isDark ? darkColors.text.secondary : colors.neutral[500],
        tabBarStyle: tabBarHidden(flowStep, route.name)
          ? { display: 'none' }
          : {
              backgroundColor: isDark ? cubanDark.bg.paper : colors.background.primary,
              borderTopColor: isDark ? darkColors.border.default : colors.neutral[200],
              paddingBottom: 8 + insets.bottom,
              paddingTop: 8,
              height: tabBarHeight(flowStep, route.name, insets.bottom),
            },
        // A name has 72 points in a bar of 360: with large text they read "Mis via…" and "TriciCo…".
        tabBarAllowFontScaling: false,
        tabBarLabelStyle: {
          fontFamily: 'Montserrat',
          fontSize: 11,
          fontWeight: '600',
        },
        // Not 'fade': two quick taps cut it halfway and left the second tab empty,
        // with only the background, until the person changed tabs again (TG-13).
        animation: 'none',
      })}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: t('tabs.home'),
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="home" size={size} color={color} />
          ),
        }}
        listeners={{ tabPress: () => triggerSelection() }}
      />
      <Tabs.Screen
        name="rides"
        options={{
          title: t('rides_history.title'),
          // The page's title does not fit in the bar in Portuguese ("Minhas viagens").
          tabBarLabel: t('tabs.rides'),
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="car" size={size} color={color} />
          ),
        }}
        listeners={{ tabPress: () => triggerSelection() }}
      />
      <Tabs.Screen
        name="wallet"
        options={{
          title: t('payment.tricicoin'),
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="wallet" size={size} color={color} />
          ),
        }}
        listeners={{ tabPress: () => triggerSelection() }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: t('tabs.profile'),
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="person" size={size} color={color} />
          ),
        }}
        listeners={{ tabPress: () => triggerSelection() }}
      />
    </Tabs>
  );
}
