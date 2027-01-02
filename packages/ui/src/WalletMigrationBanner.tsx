// ============================================================
// Wallet v2 phase 2: one-time announcement of the unit-of-account
// flip + 5% migration bonus. Shown above the wallet balance until
// the user dismisses it. Persistence is owned by the caller via
// AsyncStorage / localStorage so this component stays UI-only.
// ============================================================

import React from 'react';
import { View, Pressable } from 'react-native';
import { PlainText as Text } from './PlainText';
import { useTranslation } from '@tricigo/i18n';

export interface WalletMigrationBannerProps {
  /** Bonus % applied during migration (5 for passenger/corporate, 0 for driver). */
  bonusPct: number;
  /**
   * What the balance card next to the notice shows: the dollar value with the CUP under it, or the
   * amount in TriciCoin. The notice describes that card, so each screen says which one it draws.
   */
  card: 'usd' | 'tricicoin';
  /** Called when the user taps "Entendido" — caller persists dismissal. */
  onDismiss: () => void;
  /** Tailwind className override for the outer wrapper. */
  className?: string;
}

export function WalletMigrationBanner({
  bonusPct,
  card,
  onDismiss,
  className,
}: WalletMigrationBannerProps) {
  const { t } = useTranslation('common');
  // Driver accounts (bonus=0) get a different message — same migration but
  // we don't claim a "regalo" since they didn't pay for the TC.
  const showsBonus = bonusPct > 0;
  // TG-102 R1-04: only the percentage granted. The dollars were rebuilt from the current balance,
  // which the 00285 trigger recomputes on every movement, so the announced gift shrank after a
  // debit. The amount actually granted is not stored (only migration_bonus_pct).
  // What the card next to the notice shows, so the notice describes that card.
  const notice =
    card === 'usd'
      ? t('ui.wallet_migration_banner.notice_usd', {
          defaultValue:
            'Tu saldo ahora guarda su valor en dólares: lo ves en USD y, debajo, cuánto es en CUP (1 TriciCoin = 1 CUP).',
        })
      : t('ui.wallet_migration_banner.notice_tricicoin', {
          defaultValue: 'Tu saldo ahora guarda su valor en dólares: lo ves en TriciCoin (1 TriciCoin = 1 CUP).',
        });
  const dismiss = t('ui.wallet_migration_banner.dismiss', { defaultValue: 'Entendido' });

  return (
    <View
      className={`mb-3 rounded-2xl border border-orange-200 bg-orange-50 p-4 dark:border-orange-900/40 dark:bg-orange-950/30 ${className ?? ''}`}
    >
      {/* The notice is one piece for a screen reader. The button stays out of it, or VoiceOver cannot reach it. */}
      <View
        accessible
        accessibilityRole="alert"
        accessibilityLabel={
          showsBonus
            ? t('ui.wallet_migration_banner.a11y_bonus', {
                defaultValue: 'TriciCoin actualizado. Te regalamos un bono del {{pct}} por ciento de bienvenida.',
                pct: bonusPct.toFixed(0),
              })
            : t('ui.wallet_migration_banner.a11y', {
                defaultValue: 'TriciCoin actualizado. Tu saldo ahora guarda su valor en dólares.',
              })
        }
      >
        <Text className="text-[13px] font-bold text-orange-900 dark:text-orange-200">
          {showsBonus
            ? t('ui.wallet_migration_banner.title_bonus', { defaultValue: '🎁 ¡Nuevo TriciCoin con bono!' })
            : t('ui.wallet_migration_banner.title', { defaultValue: 'TriciCoin actualizado' })}
        </Text>
        <Text
          className="mt-1 text-[12.5px] leading-[18px] text-orange-900/80 dark:text-orange-100/80"
          style={{ fontVariant: ['tabular-nums'] }}
        >
          {/* 1 TriciCoin = 1 CUP. It said "1 TriciCoin ≡ 1 USD" until cross-review R1-01. */}
          {showsBonus
            ? `${notice} ${t('ui.wallet_migration_banner.bonus_gift', {
                defaultValue: 'Te regalamos un bono del {{pct}}% como bienvenida al nuevo modelo.',
                pct: bonusPct.toFixed(0),
              })}`
            : notice}
        </Text>
      </View>
      <Pressable
        onPress={onDismiss}
        className="mt-3 self-start rounded-full bg-orange-600 px-4 py-1.5 active:bg-orange-700"
        accessibilityRole="button"
        accessibilityLabel={dismiss}
      >
        <Text className="text-[12px] font-semibold text-white">{dismiss}</Text>
      </Pressable>
    </View>
  );
}
