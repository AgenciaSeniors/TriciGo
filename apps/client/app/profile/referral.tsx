import React, { useState, useCallback, useEffect, useRef } from 'react';
import { View, Pressable, FlatList, Keyboard, Share, RefreshControl } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import Toast from 'react-native-toast-message';
import { Screen, SCREEN_EDGES_NO_BOTTOM } from '@tricigo/ui/Screen';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@tricigo/ui/Text';
import { Card } from '@tricigo/ui/Card';
import { Button } from '@tricigo/ui/Button';
import { Input } from '@tricigo/ui/Input';
import { ScreenHeader } from '@tricigo/ui/ScreenHeader';
import { SuccessOverlay } from '@tricigo/ui/motion';
import { StatusBadge } from '@tricigo/ui/StatusBadge';
import { EmptyState } from '@tricigo/ui/EmptyState';
import { Skeleton } from '@tricigo/ui/Skeleton';
import { colors, darkColors } from '@tricigo/theme';
import { useTranslation } from '@tricigo/i18n';
import { referralService, walletService } from '@tricigo/api';
import { cubaTimeZone, formatTriciCoinName, triggerHaptic, readErrorKey } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import { useThemeStore } from '@/stores/theme.store';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import { ErrorState } from '@tricigo/ui/ErrorState';
import { referralErrorKey } from '@/lib/referralErrorText';
import type { Referral } from '@tricigo/types';

const STATUS_DISPLAY: Record<string, { bg: string; text: string; key: string }> = {
  pending: { bg: 'bg-yellow-100', text: 'text-yellow-700', key: 'profile.referral_status_pending' },
  rewarded: { bg: 'bg-green-100', text: 'text-green-700', key: 'profile.referral_status_rewarded' },
  invalidated: { bg: 'bg-red-100', text: 'text-red-700', key: 'profile.referral_status_invalidated' },
};

// Only a successful read with no setting uses the configured default.
// A failed read or an invalid value must not advertise a reward.
async function readBonus(key: string, fallback: number): Promise<number | null> {
  try {
    const raw = await walletService.getConfigValue(key);
    if (raw === null) return fallback;
    if (!/^\d+$/.test(raw)) return null;
    const value = Number(raw);
    return value <= 2_147_483_647 ? value : null;
  } catch {
    return null;
  }
}

export default function ReferralScreen() {
  const userId = useAuthStore((s) => s.user?.id);
  return <ReferralContent key={userId} userId={userId} />;
}

function ReferralContent({ userId }: { userId: string | undefined }) {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation('common');
  const resolvedScheme = useThemeStore((s) => s.resolvedScheme);
  const isDark = resolvedScheme === 'dark';

  const [myCode, setMyCode] = useState('');
  const [inputCode, setInputCode] = useState('');
  const [referrals, setReferrals] = useState<Referral[]>([]);
  const [hasBeenReferred, setHasBeenReferred] = useState<boolean | null>(null);
  const [submitting, setSubmitting] = useState(false);
  /** Shows the mark for a moment after a code is applied (TG-457). */
  const [applied, setApplied] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [offer, setOffer] = useState<{ base: number; welcome: number | null } | null>(null);
  const showWelcome = hasBeenReferred === false && (offer?.welcome ?? 0) > 0;
  const mounted = useRef(true);
  const isCurrentRider = useCallback(
    () => mounted.current && useAuthStore.getState().user?.id === userId,
    [userId],
  );

  // Focus, foreground, pull-to-refresh and Retry can overlap: only the latest
  // read may change the screen, and a full successful read clears the error.
  // The latest read also ends the loading and pull-to-refresh indicators,
  // whichever started it; an older read never touches them.
  const latestRead = useRef(0);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const fetchData = useCallback(async () => {
    const read = ++latestRead.current;
    const isCurrent = () => read === latestRead.current && isCurrentRider();
    setOffer(null);
    if (!userId) { setLoading(false); setRefreshing(false); return; }
    try {
      const [code, history, referred, base, welcome] = await Promise.all([
        referralService.getOrCreateReferralCode(userId),
        referralService.getReferralHistory(userId),
        referralService.hasBeenReferred(userId).catch(() => null),
        readBonus('referral_bonus_cup', 500),
        readBonus('referral_welcome_bonus_cup', 0),
      ]);
      if (!isCurrent()) return;
      setError(null);
      setMyCode(code);
      setReferrals(history);
      setHasBeenReferred(previous => previous === true ? true : referred);
      if (base !== null && base > 0) setOffer({ base, welcome });
    } catch (err) {
      if (!isCurrent()) return;
      setError(readErrorKey(err, 'rider.referral'));
    } finally {
      if (isCurrent()) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [userId, isCurrentRider]);

  // Stale-on-mount: refetch code + history + bonus on focus / app foreground.
  useRefreshOnFocus(fetchData);

  const handleRefresh = useCallback(() => {
    setRefreshing(true);
    return fetchData();
  }, [fetchData]);

  const handleCopyCode = async () => {
    if (!myCode || !isCurrentRider()) return;
    await Clipboard.setStringAsync(myCode);
    if (!isCurrentRider()) return;
    Toast.show({ type: 'success', text1: t('copied') });
    triggerHaptic('light');
  };

  const handleShare = async () => {
    if (!myCode || !isCurrentRider()) return;
    try {
      // UX: mirror R5's share-ride pattern — confirm the OS share
      // completed with a light haptic + toast so the rider knows their
      // referral landed somewhere instead of staring at the same
      // screen wondering if the share sheet closed prematurely.
      const result = await Share.share({
        message: showWelcome
          ? t('profile.referral_share_message', { code: myCode })
          : t('profile.referral_share_neutral_rider', { code: myCode }),
      });
      if (isCurrentRider() && result.action === Share.sharedAction) {
        triggerHaptic('light');
        Toast.show({
          type: 'success',
          text1: t('profile.referral_share_success', { defaultValue: 'Código compartido' }),
          visibilityTime: 1800,
        });
      }
    } catch {
      /* user cancelled share */
    }
  };

  const handleApplyCode = async () => {
    if (!userId || !inputCode.trim() || !isCurrentRider()) return;
    Keyboard.dismiss();
    const submittedRead = latestRead.current;
    setSubmitting(true);
    try {
      await referralService.applyReferralCode(userId, inputCode.trim());
      if (!isCurrentRider()) return;
      Toast.show({
        type: 'success',
        text1: t('profile.referral_success_title'),
        text2: showWelcome && submittedRead === latestRead.current
          ? t('profile.referral_success_message')
          : t('profile.referral_accepted_neutral_rider'),
      });
      setInputCode('');
      setHasBeenReferred(true);
      setApplied(true);
      fetchData();
    } catch (err) {
      if (!isCurrentRider()) return;
      const key = referralErrorKey(err);
      const message = key ? t(key) : err instanceof Error ? err.message : t('profile.referral_error');
      Toast.show({ type: 'error', text1: t('error'), text2: message });
    } finally {
      if (isCurrentRider()) setSubmitting(false);
    }
  };

  const renderReferral = ({ item }: { item: Referral }) => {
    const display = STATUS_DISPLAY[item.status] ?? { bg: 'bg-yellow-100', text: 'text-yellow-700', key: 'profile.referral_status_pending' };
    return (
      <Card variant="outlined" padding="md" className="mb-2">
        <View className="flex-row items-center justify-between">
          <View className="flex-1 mr-2">
            <Text variant="bodySmall" numberOfLines={1}>
              {t('profile.referral_item', { id: item.id.substring(0, 8) })}
            </Text>
            <Text variant="caption" color="tertiary" className="mt-0.5">
              {new Date(item.created_at).toLocaleDateString('es-CU', {
                day: 'numeric',
                month: 'short',
                year: 'numeric',
                // The Cuba day, not the phone's (TG-102).
                timeZone: cubaTimeZone(item.created_at),
              })}
              {' · '}
              {t('profile.referral_bonus', { amount: formatTriciCoinName(item.bonus_amount) })}
            </Text>
          </View>
          <StatusBadge
            label={t(display.key)}
            variant={item.status === 'rewarded' ? 'success' : item.status === 'invalidated' ? 'error' : 'warning'}
          />
        </View>
      </Card>
    );
  };

  // TG-329: a failed first read keeps the screen and its header, so Back stays.
  if (error) {
    return (
      <Screen bg="cuban" padded edges={SCREEN_EDGES_NO_BOTTOM}>
        <View className="pt-4 flex-1" style={{ paddingBottom: insets.bottom }}>
          <ScreenHeader title={t('profile.referral_title')} onBack={() => router.back()} />
          <ErrorState title={t('errors.generic_title', { defaultValue: 'Error' })} description={t(error)} onRetry={() => { setError(null); setApplied(false); fetchData(); }} />
        </View>
      </Screen>
    );
  }

  return (
    <View style={{ flex: 1 }}>
    <Screen bg="cuban" padded edges={SCREEN_EDGES_NO_BOTTOM}>
      <View className="pt-4 flex-1">
        <ScreenHeader title={t('profile.referral_title')} onBack={() => router.back()} />

        <FlatList
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingBottom: insets.bottom }}
          data={referrals}
          keyExtractor={(item) => item.id}
          renderItem={renderReferral}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor="#FF4D00" />
          }
          ListHeaderComponent={
            <View>
              {/* My Code Section */}
              <Card variant="filled" padding="lg" className="mb-6 bg-primary-50 items-center">
                <Text variant="bodySmall" color="secondary" className="mb-2">
                  {t('profile.referral_your_code')}
                </Text>
                {loading && !myCode ? (
                  <View className="mb-3">
                    <Skeleton width={160} height={32} />
                  </View>
                ) : (
                  <Pressable onPress={handleCopyCode} className="flex-row items-center mb-3">
                    <Text variant="h2" color="primary" className="tracking-widest">
                      {myCode || '...'}
                    </Text>
                    {myCode ? (
                      <Ionicons name="copy-outline" size={20} color={isDark ? colors.primary[400] : colors.primary[500]} style={{ marginLeft: 8 }} />
                    ) : null}
                  </Pressable>
                )}
                <Button
                  title={t('profile.referral_share')}
                  variant="primary"
                  size="md"
                  onPress={handleShare}
                  disabled={!myCode}
                />
                {offer ? (
                  <Text variant="caption" color="tertiary" className="mt-3 text-center">
                    {t('profile.referral_share_help', { bonus: formatTriciCoinName(offer.base) })}
                  </Text>
                ) : null}
              </Card>

              {hasBeenReferred === false ? (
                <Card variant="outlined" padding="md" className="mb-6">
                  <Text variant="body" className="font-semibold mb-3">
                    {t('profile.referral_have_code')}
                  </Text>
                  {showWelcome && offer?.welcome ? (
                    <Text variant="caption" color="secondary" className="mb-3">
                      {t('profile.referral_welcome_bonus_note_rider', { bonus: formatTriciCoinName(offer.welcome) })}
                    </Text>
                  ) : null}
                  <Input
                    placeholder={t('profile.referral_enter_code')}
                    value={inputCode}
                    onChangeText={setInputCode}
                    autoCapitalize="characters"
                  />
                  <Button
                    title={t('profile.referral_apply')}
                    variant="outline"
                    size="md"
                    fullWidth
                    onPress={handleApplyCode}
                    loading={submitting}
                    disabled={!inputCode.trim() || submitting}
                    disabledReason={inputCode.trim() ? '' : t('profile.referral_code_missing')}
                    className="mt-2"
                  />
                </Card>
              ) : hasBeenReferred ? (
                <Card variant="outlined" padding="md" className="mb-6">
                  <View className="flex-row items-center">
                    <Ionicons name="checkmark-circle" size={20} color={colors.success.DEFAULT} />
                    <Text variant="bodySmall" color="secondary" className="ml-2">
                      {t('profile.referral_already_applied')}
                    </Text>
                  </View>
                </Card>
              ) : null}
              {referrals.length > 0 ? (
                <Text variant="h4" className="mb-3">{t('profile.referral_history')}</Text>
              ) : null}
            </View>
          }
          ListEmptyComponent={
            !loading ? (
              <EmptyState
                icon="gift-outline"
                title={t('profile.referral_empty')}
              />
            ) : null
          }
        />
      </View>
    </Screen>
      {applied ? <SuccessOverlay title={t('profile.referral_applied', { defaultValue: '¡Código aplicado!' })} onDone={() => setApplied(false)} /> : null}
    </View>
  );
}
