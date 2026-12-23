// ============================================================
// TG-115: the rider home while it loads (until the wallet answers, or 3 s).
//
// It draws the home itself, as placeholders: the top bar, the balance card,
// "¿A dónde vamos hoy?" with its search pill, and the services row, on the
// cream page and the home's elev1 cards. It used to draw the old "fullscreen
// map" layout (an elev2 block and a bottom sheet), a map the home no longer
// has. The placeholders are colors.skeleton, 3:1 or more against these
// surfaces in both themes (homeLoading.screen.test.tsx).
// ============================================================

import React from 'react';
import { StatusBar, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { cubanDark, cubanLight } from '@tricigo/theme';
import { Skeleton } from '@tricigo/ui/Skeleton';

export interface HomeLoadingStateProps {
  mode: 'light' | 'dark';
  /** Space above the top bar, the one the home uses (the safe area when online). */
  topInset: number;
}

const SERVICE_TILES = 5;

export function HomeLoadingState({ mode, topInset }: HomeLoadingStateProps) {
  const { t } = useTranslation('common');
  const tokens = mode === 'dark' ? cubanDark : cubanLight;
  const card = { backgroundColor: tokens.bg.elev1, borderWidth: 1, borderColor: tokens.line };

  const placeholder = (
    width: number | string,
    height: number,
    radius = 8,
    style?: { marginTop?: number; marginBottom?: number },
  ) => (
    <Skeleton
      testID="home-loading-placeholder"
      mode={mode}
      width={width}
      height={height}
      borderRadius={radius}
      style={style}
    />
  );

  return (
    <View
      testID="home-loading"
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={t('loading')}
      accessibilityState={{ busy: true }}
      style={{ flex: 1, backgroundColor: tokens.bg.paper, paddingTop: topInset + 8, paddingHorizontal: 20 }}
    >
      <StatusBar barStyle={mode === 'dark' ? 'light-content' : 'dark-content'} />

      {/* Top bar: the TriciGo wordmark, and the theme, notifications and avatar buttons. */}
      <View
        testID="home-loading-header"
        style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 18 }}
      >
        {placeholder(76, 20, 6)}
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {[0, 1, 2].map((i) => (
            <React.Fragment key={i}>{placeholder(36, 36, 18)}</React.Fragment>
          ))}
        </View>
      </View>

      {/* Balance card (BalanceHeroCard): label, then the amount. */}
      <View testID="home-loading-balance" style={[card, { borderRadius: 24, padding: 18 }]}>
        {placeholder('38%', 10, 5)}
        {placeholder('55%', 32, 8, { marginTop: 12 })}
      </View>

      {/* "¿A dónde vamos hoy?" and the search pill under it. */}
      <View testID="home-loading-destination" style={{ marginTop: 28 }}>
        {placeholder('72%', 28, 8)}
        <View
          style={[
            card,
            {
              marginTop: 14,
              borderRadius: 999,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
              paddingHorizontal: 18,
              paddingVertical: 14,
            },
          ]}
        >
          {placeholder(20, 20, 10)}
          {placeholder('55%', 14, 7)}
        </View>
      </View>

      {/* SERVICIOS: five tiles in a row, an icon and a name each. */}
      <View testID="home-loading-services" style={{ marginTop: 28 }}>
        {placeholder(84, 10, 5, { marginBottom: 10 })}
        <View style={{ flexDirection: 'row', gap: 7 }}>
          {Array.from({ length: SERVICE_TILES }, (_, i) => (
            <View
              key={i}
              testID="home-loading-service"
              style={[
                card,
                { flex: 1, borderRadius: 16, paddingVertical: 14, paddingHorizontal: 4, alignItems: 'center' },
              ]}
            >
              {placeholder(40, 40, 12)}
              {placeholder('70%', 10, 5, { marginTop: 10 })}
            </View>
          ))}
        </View>
      </View>
    </View>
  );
}
