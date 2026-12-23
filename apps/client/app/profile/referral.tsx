import React, { useState, useCallback, useRef } from 'react';
import { View, Pressable, FlatList, Share, RefreshControl } from 'react-native';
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
import { cubaTimeZone, formatTriciCoinName, getErrorMessage, triggerHaptic } from '@tricigo/utils';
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
  // PASS #3 REFERRAL-HARDCODE: bonus is admin-configurable (mig 00395,
  // platform_config.referral_bonus_cup). Default 500 until fetched.
  const [bonusCup, setBonusCup] = useState(500);
  // 00477: optional welcome bonus for the REFEREE (0 = off, hides the note).
  const [welcomeBonusCup, setWelcomeBonusCup] = useState(0);

  // Focus, foreground, pull-to-refresh and Retry can overlap: only the latest
  // read may change the screen, and a full successful read clears the error.
  // The latest read also ends the loading and pull-to-refresh indicators,
  // whichever started it; an older read never touches them.
  const latestRead = useRef(0);

  const fetchData = useCallback(async () => {
    const read = ++latestRead.current;
    if (!userId) { setLoading(false); setRefreshing(false); return; }
    try {
      const [code, history, referred, bonusRaw, welcomeRaw] = await Promise.all([
        referralService.getOrCreateReferralCode(userId),
        referralService.getReferralHistory(userId),
        referralService.hasBeenReferred(userId).catch(() => null),
        walletService.getConfigValue('referral_bonus_cup').catch(() => null),
        walletService.getConfigValue('referral_welcome_bonus_cup').catch(() => null),
      ]);
      if (read !== latestRead.current) return;
      setError(null);
      setMyCode(code);
      setReferrals(history);
      setHasBeenReferred(previous => previous === true ? true : referred);
      const parsedBonus = bonusRaw != null ? parseInt(bonusRaw, 10) : NaN;
      if (Number.isFinite(parsedBonus) && parsedBonus > 0) setBonusCup(parsedBonus);
      const parsedWelcome = welcomeRaw != null ? parseInt(welcomeRaw, 10) : NaN;
      if (Number.isFinite(parsedWelcome) && parsedWelcome > 0) setWelcomeBonusCup(parsedWelcome);
    } catch (err) {
      if (read !== latestRead.current) return;
      setError(getErrorMessage(err));
    } finally {
      if (read === latestRead.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [userId]);

  // Stale-on-mount: refetch code + history + bonus on focus / app foreground.
  useRefreshOnFocus(fetchData);

  const handleRefresh = useCallback(() => {
    setRefreshing(true);
    return fetchData();
  }, [fetchData]);

  const handleCopyCode = async () => {
    if (!myCode) return;
    await Clipboard.setStringAsync(myCode);
    Toast.show({ type: 'success', text1: t('copied') });
    triggerHaptic('light');
  };

  const handleShare = async () => {
    try {
      // UX: mirror R5's share-ride pattern — confirm the OS share
      // completed with a light haptic + toast so the rider knows their
      // referral landed somewhere instead of staring at the same
      // screen wondering if the share sheet closed prematurely.
      const result = await Share.share({
        message: t('profile.referral_share_message', { code: myCode }),
      });
      if (result.action === Share.sharedAction) {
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
    if (!userId || !inputCode.trim()) return;
    setSubmitting(true);
    try {
      await referralService.applyReferralCode(userId, inputCode.trim());
      Toast.show({ type: 'success', text1: t('profile.referral_success_title'), text2: t('profile.referral_success_message') });
      setInputCode('');
      setHasBeenReferred(true);
      setApplied(true);
      fetchData();
    } catch (err) {
      const key = referralErrorKey(err);
      const message = key ? t(key) : err instanceof Error ? err.message : t('profile.referral_error');
      Toast.show({ type: 'error', text1: t('error'), text2: message });
    } finally {
      setSubmitting(false);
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
          <ErrorState title={t('errors.generic_title', { defaultValue: 'Error' })} description={error} onRetry={() => { setError(null); setApplied(false); fetchData(); }} />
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
                <Text variant="caption" color="tertiary" className="mt-3 text-center">
                  {t('profile.referral_share_help', { bonus: formatTriciCoinName(bonusCup) })}
                </Text>
              </Card>

              {hasBeenReferred === false ? (
                <Card variant="outlined" padding="md" className="mb-6">
                  <Text variant="body" className="font-semibold mb-3">
                    {t('profile.referral_have_code')}
                  </Text>
                  {welcomeBonusCup > 0 ? (
                    <Text variant="caption" color="secondary" className="mb-3">
                      {t('profile.referral_welcome_bonus_note_rider', { bonus: formatTriciCoinName(welcomeBonusCup) })}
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
