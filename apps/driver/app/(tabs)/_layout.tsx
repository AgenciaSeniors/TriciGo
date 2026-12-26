import React from 'react';
import { Platform } from 'react-native';
import { Tabs } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from '@tricigo/i18n';
import { colors, cubanDark } from '@tricigo/theme';
import { useDriverRideStore } from '@/stores/ride.store';
import { usePhoneScheme } from '@/stores/theme.store';
import { mapSceneStyle } from '@/lib/mapScene';
import { tabBarHidden } from '@/lib/tabBar';
import { homeTabBarHeight } from '@/utils/homeSheet';
import { NotificationPermissionSheet } from '@/components/NotificationPermissionSheet';
import { UpdateAvailableSheet } from '@/components/UpdateAvailableSheet';
import { MarketingConsentSheet } from '@/components/MarketingConsentSheet';

export default function TabLayout() {
  const { t } = useTranslation('driver');
  const insets = useSafeAreaInsets();
  // BUG-235: hide bottom tabs during an active trip so the driver focuses
  // on the map + trip controls. Tabs (Earnings, Billetera, Mis viajes,
  // Perfil) aren't relevant while driving and steal ~80pt of screen.
  const activeTrip = useDriverRideStore((s) => s.activeTrip);
  const inActiveTrip = tabBarHidden(activeTrip);
  const phoneScheme = usePhoneScheme();

  return (
    <>
      <Tabs
        screenOptions={{
          headerShown: false,
          tabBarActiveTintColor: colors.brand.orange,
          // neutral[500] was at 3.87:1 on the bar.
          tabBarInactiveTintColor: colors.neutral[400],
          // A name has 72 points at 360 wide: with the phone's text at 130 % it read «Gananc…».
          tabBarAllowFontScaling: false,
          tabBarStyle: inActiveTrip
            ? { display: 'none' }
            : {
                backgroundColor: cubanDark.bg.paper,
                borderTopColor: 'rgba(255,255,255,0.06)',
                borderTopWidth: 1,
                paddingBottom: 8 + insets.bottom,
                paddingTop: 8,
                height: homeTabBarHeight(insets.bottom),
                ...(Platform.OS === 'web'
                  ? { backdropFilter: 'blur(20px)', WebkitBackdropFilter: 'blur(20px)', backgroundColor: 'rgba(10,14,26,0.92)' } as any
                  : {}),
              },
          tabBarLabelStyle: {
            fontFamily: 'Inter',
            fontSize: 11,
            fontWeight: '600',
            letterSpacing: 0.2,
          },
        }}
      >
        <Tabs.Screen
          name="index"
          options={{
            title: t('common.home_tab', { defaultValue: 'Inicio' }),
            sceneStyle: mapSceneStyle(phoneScheme),
            tabBarIcon: ({ color, size }) => (
              <Ionicons name="navigate" size={size} color={color} />
            ),
          }}
        />
        <Tabs.Screen
          name="earnings"
          options={{
            title: t('earnings.title'),
            // Short tab label so it never truncates on narrow phones; the long
            // descriptive title stays for the in-screen header (EarningsHeader).
            tabBarLabel: t('common.earnings_tab', { defaultValue: 'Ganancias' }),
            tabBarIcon: ({ color, size }) => (
              <Ionicons name="cash" size={size} color={color} />
            ),
          }}
        />
        <Tabs.Screen
          name="wallet"
          options={{
            // TG-81: the driver's balance is "TriciCoin", like the rider's.
            title: t('wallet.balance_title', { defaultValue: 'TriciCoin' }),
            tabBarLabel: t('common.wallet_tab', { defaultValue: 'TriciCoin' }),
            tabBarIcon: ({ color, size }) => (
              <Ionicons name="wallet" size={size} color={color} />
            ),
          }}
        />
        <Tabs.Screen
          name="trips"
          options={{
            title: t('trips_history.title'),
            // The page's title does not fit in the bar in Portuguese ("Minhas viagens").
            tabBarLabel: t('common.trips_tab', { defaultValue: 'Mis viajes' }),
            tabBarIcon: ({ color, size }) => (
              <Ionicons name="list" size={size} color={color} />
            ),
          }}
        />
        <Tabs.Screen
          name="profile"
          options={{
            title: t('common.profile_tab', { defaultValue: 'Perfil' }),
            tabBarIcon: ({ color, size }) => (
              <Ionicons name="person" size={size} color={color} />
            ),
          }}
        />
      </Tabs>
      <NotificationPermissionSheet />
      <UpdateAvailableSheet />
      <MarketingConsentSheet />
    </>
  );
}
