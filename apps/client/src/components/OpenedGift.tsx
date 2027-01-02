import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, useWindowDimensions, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Text } from '@tricigo/ui/Text';
import { useTranslation } from '@tricigo/i18n';
import { walletService } from '@tricigo/api/services/wallet';
import { formatTriciCoin, getRelativeDay, logger, movementNote, triggerHaptic } from '@tricigo/utils';
import type { WalletMovement } from '@tricigo/types';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import { useTokens } from '@/hooks/useTokens';
import { creditColor, ROW_AMOUNT, ROW_BODY, rowWords } from '@/lib/walletRow';
import { useThemeStore } from '@/stores/theme.store';

const TRANSFER_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

interface OpenedGiftLookup {
  gift: WalletMovement | null;
  /** The last question got no answer: the card offers to ask again. */
  failed: boolean;
  looking: boolean;
  retry: () => void;
}

/**
 * A gift opened from its notification (?gift=<transfer id>&opened=<tap>). The history moves on (the
 * daily exchange rate adjustment adds rows), and the gift of a driver goes to the driver's wallet,
 * which is not this one. It stays until the person leaves the tab. A question that failed is asked
 * again when they come back to the tab or the connection returns. Another account that signs in here
 * opened nothing.
 */
export function useOpenedGift(userId: string | undefined): OpenedGiftLookup {
  // Anybody can write the link: a param that it repeats comes as a new array in each render.
  const params = useLocalSearchParams<{ gift?: string | string[]; opened?: string | string[] }>();
  const giftId = typeof params.gift === 'string' && TRANSFER_ID.test(params.gift) ? params.gift : null;
  const visit = `${giftId} ${params.opened}`;
  const openedByRef = useRef({ visit: '', userId: '' });
  const [gift, setGift] = useState<WalletMovement | null>(null);
  const [failed, setFailed] = useState(false);
  const [looking, setLooking] = useState(false);
  /** The newest question: the answer of another one (another account, another gift) says nothing. */
  const newestRef = useRef(0);
  const reconnectionsRef = useRef(0);

  const look = useCallback(async () => {
    if (!userId || !giftId) return;
    if (openedByRef.current.visit !== visit) openedByRef.current = { visit, userId };
    if (openedByRef.current.userId !== userId) return;
    const mine = ++newestRef.current;
    setLooking(true);
    for (;;) {
      const reconnections = reconnectionsRef.current;
      try {
        const movement = await walletService.getGiftMovement(giftId);
        if (mine !== newestRef.current) return;
        setGift(movement);
        setFailed(false);
      } catch (err) {
        if (mine !== newestRef.current) return;
        logger.warn('The gift could not be read', { error: err instanceof Error ? err.message : JSON.stringify(err) });
        // The connection came back while this one waited to fail.
        if (reconnections !== reconnectionsRef.current) continue;
        setFailed(true);
      }
      setLooking(false);
      return;
    }
  }, [userId, giftId, visit]);

  useEffect(() => {
    void look();
    return () => {
      newestRef.current += 1;
      setGift(null);
      setFailed(false);
      setLooking(false);
    };
  }, [look]);

  useFocusEffect(useCallback(() => () => setGift(null), []));
  useRefreshOnFocus(() => { if (failed && !looking) void look(); });
  const online = useOnlineStatus();
  const wasOnlineRef = useRef(online);
  useEffect(() => {
    const cameBack = online && !wasOnlineRef.current;
    wasOnlineRef.current = online;
    if (!cameBack) return;
    reconnectionsRef.current += 1;
    if (failed && !looking) void look();
  }, [online, failed, looking, look]);

  return { gift, failed, looking, retry: () => { if (!looking) void look(); } };
}

const BOX = { borderRadius: 14, padding: 14, marginBottom: 12 } as const;

/** The gift above the history of the wallet, in the app and on its web version. */
export function OpenedGift({ lookup: { gift, failed, looking, retry }, accountId }: {
  lookup: OpenedGiftLookup;
  /** The wallet on screen: a gift that is not in it says where it is. */
  accountId: string | null;
}) {
  const { t } = useTranslation('common');
  const tokens = useTokens();
  const isDark = useThemeStore((s) => s.resolvedScheme) === 'dark';
  const { fontScale } = useWindowDimensions();
  const words = rowWords(fontScale);
  const detail = { color: tokens.ink.secondary, fontSize: 13, marginTop: 2 } as const;

  if (failed) {
    return (
      <View style={{ ...BOX, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 12, backgroundColor: tokens.bg.elev1 }}>
        <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 160, ...(fontScale > 1.3 ? { minWidth: 160 } : null) }} accessibilityLiveRegion="polite">
          <Text style={{ color: tokens.ink.primary, fontWeight: '700', fontSize: 14 }}>{t('wallet.gift_opened_failed')}</Text>
          <Text style={detail}>{t('wallet.movements_load_failed_desc')}</Text>
        </View>
        <Pressable
          onPress={() => { triggerHaptic('light'); retry(); }}
          disabled={looking}
          accessibilityRole="button"
          accessibilityLabel={t('retry')}
          aria-busy={looking}
          style={{ minHeight: 44, minWidth: 44, justifyContent: 'center', opacity: looking ? 0.5 : 1 }}
        >
          <Text style={{ color: tokens.ink.primary, fontWeight: '700', fontSize: 14 }}>{t('retry')}</Text>
        </Pressable>
      </View>
    );
  }
  if (!gift) return null;
  const title = t('wallet.gift_opened_title', { defaultValue: 'Te regalaron TriciCoin' });
  const note = movementNote(gift, title);
  return (
    <View
      accessible
      style={{ ...BOX, flexDirection: 'row', backgroundColor: tokens.bg.elev1, borderWidth: 1.5, borderColor: tokens.accent.orange }}
    >
      <View style={ROW_BODY}>
        <View style={words}>
          <Text style={{ color: tokens.ink.primary, fontWeight: '700', fontSize: 14 }}>
            {title}
          </Text>
          {note && <Text style={detail}>{note}</Text>}
          {gift.gift_reversed && (
            <Text style={detail}>{t('wallet.gift_opened_reversed', { defaultValue: 'Este regalo se revirtió después.' })}</Text>
          )}
          {gift.account_id !== accountId && gift.account_type === 'tricicoin' && (
            <Text style={detail}>
              {t('wallet.gift_opened_driver', { defaultValue: 'Este regalo está en tu saldo de conductor: lo ves en la app TriciGo Conductor.' })}
            </Text>
          )}
          <Text style={{ ...detail, fontSize: 12 }}>{getRelativeDay(gift.created_at, t('today'), t('yesterday'))}</Text>
        </View>
        <View style={ROW_AMOUNT}>
          <Text style={{ color: creditColor(isDark), fontWeight: '700', fontSize: 15, textAlign: 'right', fontVariant: ['tabular-nums'] }}>
            +{formatTriciCoin(gift.net_amount)}
          </Text>
        </View>
      </View>
    </View>
  );
}
