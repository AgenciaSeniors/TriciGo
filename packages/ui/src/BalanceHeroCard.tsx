/**
 * BalanceHeroCard — prominent TriciCoin balance display.
 *
 * First thing the user sees on home. Shows the TriciCoin amount + USD equivalent
 * at the current exchange rate, with a subtle orange radial glow on
 * the right side for depth (no material elevation — respects the flat
 * "cuban modern" aesthetic).
 *
 * Reference: docs/DESIGN_CLIENT_HOME.md §4
 */
import React from 'react';
import { View, Text as RNText, StyleSheet, Pressable } from 'react-native';
import { colors, cubanLight, cubanDark } from '@tricigo/theme';

export interface BalanceHeroCardProps {
  /**
   * Balance in TriciCoin (= CUP internally, 1 TC = 1 CUP). `null` when it is
   * not known (no read reached the server): the card shows "—", never a 0 that
   * makes the rider think the money is gone (TG-91).
   */
  balanceTc: number | null;
  /** USD equivalent at current exchange rate; `null` hides it. */
  balanceUsd: number | null;
  mode?: 'light' | 'dark';
  onPress?: () => void;
  label?: string;
  /** A line under the amount, e.g. "Último saldo conocido" while offline. */
  note?: string;
}

function formatTc(n: number): string {
  return n.toLocaleString('es-CU', { maximumFractionDigits: 0 });
}

function formatUsd(n: number): string {
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function BalanceHeroCard({
  balanceTc,
  balanceUsd,
  mode = 'light',
  onPress,
  label = 'Saldo disponible',
  note,
}: BalanceHeroCardProps) {
  const tokens = mode === 'dark' ? cubanDark : cubanLight;

  const inner = (
    <View
      style={[
        styles.card,
        {
          backgroundColor: tokens.bg.elev1,
          borderColor: tokens.line,
        },
      ]}
    >
      {/* Radial glow on the right: concentric rings, each a faint layer of the
          glow color, so it fades out with no edge (QA R8-07: a flat 140 px
          block drew a hard rectangle across the card). */}
      {GLOW_RINGS.map((size) => (
        <View
          key={size}
          pointerEvents="none"
          style={[
            styles.glowRing,
            {
              width: size,
              height: size,
              borderRadius: size / 2,
              top: GLOW_CENTER.top - size / 2,
              right: GLOW_CENTER.right - size / 2,
              backgroundColor: tokens.accent.orangeGlow,
            },
          ]}
        />
      ))}

      <View style={styles.labelRow}>
        <View style={[styles.labelDiamond, { backgroundColor: tokens.accent.orange }]} />
        <RNText style={[styles.label, { color: tokens.ink.subtle }]}>
          {label.toUpperCase()}
        </RNText>
      </View>

      <View style={styles.row}>
        <View style={styles.amountRow}>
          {/* Long balances (e.g. "1,234,567") must shrink instead of wrapping
              into the USD column on narrow (320-360dp) screens. */}
          <RNText
            style={[styles.amount, { color: tokens.ink.primary }]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.6}
          >
            {balanceTc === null ? '—' : formatTc(balanceTc)}
          </RNText>
          <RNText style={[styles.unit, { color: tokens.ink.secondary }]}>TriciCoin</RNText>
        </View>
        {balanceTc !== null && balanceUsd !== null && (
          // The warm accent is for the dark card (8:1); on the light one it read at 1.6:1.
          // The dollars of the TriciCoin tab have the same two colours.
          <RNText style={[styles.usd, { color: mode === 'dark' ? tokens.accent.warm : colors.warning.dark }]} numberOfLines={1}>
            {formatUsd(balanceUsd)} USD
          </RNText>
        )}
      </View>
      {note ? (
        <RNText style={[styles.note, { color: tokens.ink.secondary }]}>{note}</RNText>
      ) : null}
    </View>
  );

  if (onPress) {
    return <Pressable onPress={onPress}>{inner}</Pressable>;
  }
  return inner;
}

/** Diameters of the glow rings, largest first; their layers add up toward the center. */
const GLOW_RINGS = [260, 245, 230, 215, 200, 185, 170, 155, 140, 125, 110, 95, 80, 65, 50, 35] as const;
/** Center of the glow, measured from the card's top and right edges. */
const GLOW_CENTER = { top: 10, right: 30 } as const;

const styles = StyleSheet.create({
  card: {
    borderRadius: 24,
    borderWidth: 1,
    padding: 18,
    overflow: 'hidden',
    position: 'relative',
  },
  glowRing: {
    position: 'absolute',
    // 16 layers of 5 % add up to about the old glow at the center; each step
    // between rings is one or two color levels, so no ring edge shows.
    opacity: 0.05,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  labelDiamond: {
    width: 6,
    height: 6,
    transform: [{ rotate: '45deg' }],
  },
  label: {
    fontFamily: 'JetBrainsMono_600SemiBold',
    fontSize: 10,
    letterSpacing: 1.8,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    marginTop: 8,
    gap: 12,
  },
  amountRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    flexShrink: 1,
  },
  amount: {
    fontFamily: 'BricolageGrotesque_700Bold',
    fontSize: 32,
    letterSpacing: -1.2,
    // RN Text defaults to flexShrink 0 — without this the amount keeps its
    // intrinsic width and adjustsFontSizeToFit never engages, pushing the
    // "TriciCoin" unit out of the row instead of shrinking the number.
    flexShrink: 1,
  },
  unit: {
    fontFamily: 'BricolageGrotesque_500Medium',
    fontSize: 14,
    marginLeft: 4,
  },
  usd: {
    fontFamily: 'JetBrainsMono_500Medium',
    fontSize: 13,
  },
  note: {
    fontFamily: 'Inter_500Medium',
    fontSize: 12,
    marginTop: 6,
  },
});
