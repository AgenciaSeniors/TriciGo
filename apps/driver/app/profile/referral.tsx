import React, { useState, useCallback, useRef } from 'react';
import { View, FlatList, Keyboard, Alert, Share } from 'react-native';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import { usePageScheme } from '@/hooks/usePageScheme';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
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
import { cubanLight, cubanDark, SCREEN_GUTTER } from '@tricigo/theme';
import { useTranslation } from '@tricigo/i18n';
import { referralService, walletService } from '@tricigo/api';
import { formatTriciCoinName, cubaTimeZone } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import type { Referral } from '@tricigo/types';

const STATUS_DISPLAY: Record<string, { key: string }> = {
  pending: { key: 'profile.referral_status_pending' },
  rewarded: { key: 'profile.referral_status_rewarded' },
  invalidated: { key: 'profile.referral_status_invalidated' },
};

function amount(raw: string | null) {
  if (raw === null || !/^\d+$/.test(raw.trim())) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : null;
}

// A confirmed zero inherits the general amount (00615). An unavailable
// override is unknown, so the general amount cannot be promised instead.
function effective(override: number | null, base: number | null) {
  return override === 0 ? base : override;
}

export default function DriverReferralScreen() {
  const userId = useAuthStore((s) => s.user?.id);
  return <ReferralContent key={userId} userId={userId} />;
}

function ReferralContent({ userId }: { userId: string | undefined }) {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation('common');
  const colorScheme = usePageScheme();
  const isDark = colorScheme === 'dark';
  const palette = isDark ? cubanDark : cubanLight;

  const [myCode, setMyCode] = useState('');
  const [inputCode, setInputCode] = useState('');
  const [referrals, setReferrals] = useState<Referral[]>([]);
  const [hasBeenReferred, setHasBeenReferred] = useState<boolean | null>(null);
  const [submitting, setSubmitting] = useState(false);
  /** The notice of the code just applied: the mark shows for a moment, then this (TG-457). */
  const [applied, setApplied] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [rewards, setRewards] = useState<{ rider: number | null; driver: number | null; welcome: number | null; invited: number | null } | null>(null);
  const rider = rewards?.rider ?? 0;
  const driver = rewards?.driver ?? 0;
  const welcome = driver > 0 ? rewards?.welcome ?? 0 : 0;
  // Who gets the shared code can be a rider or a driver: the amount that both of them would get.
  const invited = rider > 0 ? rewards?.invited ?? 0 : 0;
  const invitation = rider && driver
    ? rider === driver
      ? t('profile.referral_share_help', { bonus: formatTriciCoinName(rider) })
      : t('profile.referral_share_help_driver', {
          bonusDriver: formatTriciCoinName(driver), bonus: formatTriciCoinName(rider),
        })
    : driver
      ? t('profile.referral_driver_only', { bonus: formatTriciCoinName(driver) })
      : rider ? t('profile.referral_rider_only', { bonus: formatTriciCoinName(rider) }) : null;

  const latestRead = useRef(0);
  const fetchData = useCallback(async () => {
    const read = ++latestRead.current;
    if (!userId) return;
    setRewards(null);
    try {
      const [code, history, referred, bonusRaw, welcomeRaw, driverBonusRaw, driverWelcomeRaw] = await Promise.all([
        referralService.getOrCreateReferralCode(userId),
        referralService.getReferralHistory(userId),
        referralService.hasBeenReferred(userId).catch(() => null),
        walletService.getConfigValue('referral_bonus_cup').catch(() => null),
        walletService.getConfigValue('referral_welcome_bonus_cup').catch(() => null),
        walletService.getConfigValue('referral_bonus_driver_cup').catch(() => null),
        walletService.getConfigValue('referral_welcome_bonus_driver_cup').catch(() => null),
      ]);
      if (read !== latestRead.current) return;
      setMyCode(code);
      setReferrals(history);
      setHasBeenReferred(previous => previous === true ? true : referred);
      const base = amount(bonusRaw);
      setRewards({
        rider: base,
        driver: effective(amount(driverBonusRaw), base),
        welcome: effective(amount(driverWelcomeRaw), amount(welcomeRaw)),
        invited: amount(welcomeRaw),
      });
    } catch (err) {
      if (read !== latestRead.current) return;
      setHasBeenReferred(previous => previous === true ? true : null);
      console.warn('[Referral] Failed to load:', err);
    } finally {
      if (read === latestRead.current) setLoading(false);
    }
  }, [userId]);

  useRefreshOnFocus(fetchData);

  const handleShare = async () => {
    try {
      await Share.share({
        message: invited > 0
          ? t('profile.referral_share_message', { code: myCode })
          : t('profile.referral_share_neutral_rider', { code: myCode }),
      });
    } catch {
      /* user cancelled share */
    }
  };

  const handleApplyCode = async () => {
    if (!userId || !inputCode.trim()) return;
    Keyboard.dismiss();
    setSubmitting(true);
    try {
      await referralService.applyReferralCode(userId, inputCode.trim());
      setInputCode('');
      setHasBeenReferred(true);
      // Chosen now: the amounts are read again while the mark shows.
      setApplied(welcome > 0 ? t('profile.referral_success_message') : t('profile.referral_accepted_neutral_rider'));
      fetchData();
    } catch (err) {
      const message = err instanceof Error ? err.message : t('profile.referral_error');
      Alert.alert(t('error'), message);
    } finally {
      setSubmitting(false);
    }
  };

  const renderReferral = ({ item }: { item: Referral }) => {
    const display = STATUS_DISPLAY[item.status] ?? { key: 'profile.referral_status_pending' };
    return (
      <Card theme="light" variant="filled" padding="md" className="mb-2 bg-white">
        <View className="flex-row items-center justify-between">
          <View className="flex-1 mr-2">
            <Text variant="bodySmall" color="primary" numberOfLines={1}>
              {t('profile.referral_item', { id: item.id.substring(0, 8) })}
            </Text>
            <Text variant="caption" color="primary" className="mt-0.5 opacity-50">
              {new Date(item.created_at).toLocaleDateString('es-CU', {
                day: 'numeric',
                month: 'short',
                year: 'numeric',
                timeZone: cubaTimeZone(item.created_at),
              })}
              {' \u00b7 '}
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

  // After the mark, not over it: this notice waits for the person.
  const showAppliedNotice = () => {
    setApplied(null);
    if (applied) Alert.alert(t('profile.referral_success_title'), applied);
  };

  return (
    <View style={{ flex: 1 }}>
    <Screen bg="cuban" statusBarStyle={isDark ? 'light-content' : 'dark-content'} padded={false} edges={SCREEN_EDGES_NO_BOTTOM}>
      <View style={{ flex: 1, backgroundColor: palette.bg.paper, paddingHorizontal: SCREEN_GUTTER }} className="pt-4">
        <ScreenHeader
          title={t('profile.referral_title')}
          onBack={() => router.back()}
        />

        <FlatList
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingBottom: insets.bottom }}
          data={referrals}
          keyExtractor={(item) => item.id}
          renderItem={renderReferral}
          ListHeaderComponent={
            <View>
              {/* My Code Section */}
              <Card theme="light" variant="filled" padding="lg" className="mb-6 bg-white items-center">
                <Text variant="bodySmall" color="secondary" className="mb-2">
                  {t('profile.referral_your_code')}
                </Text>
                <Text variant="h2" color="accent" className="mb-3 tracking-widest">
                  {myCode || '...'}
                </Text>
                <Button
                  title={t('profile.referral_share')}
                  variant="primary"
                  size="md"
                  onPress={handleShare}
                  disabled={!myCode}
                />
                {invitation && (
                  <Text variant="caption" color="primary" className="mt-3 text-center opacity-50">
                    {invitation}
                  </Text>
                )}
              </Card>

              {/* Apply Code Section */}
              {hasBeenReferred === false && (
                <Card theme="light" variant="filled" padding="md" className="mb-6 bg-white">
                  <Text variant="body" color="primary" className="font-semibold mb-3">
                    {t('profile.referral_have_code')}
                  </Text>
                  {welcome > 0 ? (
                    <Text variant="caption" color="secondary" className="mb-3">
                      {t('profile.referral_welcome_bonus_note_driver', { bonus: formatTriciCoinName(welcome) })}
                    </Text>
                  ) : null}
                  <Input
                    label=""
                    placeholder={t('profile.referral_enter_code')}
                    value={inputCode}
                    onChangeText={setInputCode}
                    autoCapitalize="characters"
                    variant="light"
                  />
                  <Button
                    title={t('profile.referral_apply')}
                    variant="outline"
                    size="md"
                    fullWidth
                    onPress={handleApplyCode}
                    loading={submitting}
                    forceLight
                    disabled={!inputCode.trim() || submitting}
                    disabledReason={inputCode.trim() ? '' : t('profile.referral_code_missing')}
                    className="mt-2"
                  />
                </Card>
              )}

              {hasBeenReferred && (
                <Card theme="light" variant="filled" padding="md" className="mb-6 bg-white">
                  <View className="flex-row items-center">
                    <Ionicons name="checkmark-circle" size={20} color="#22C55E" />
                    <Text variant="bodySmall" color="primary" className="ml-2 opacity-70">
                      {t('profile.referral_already_applied')}
                    </Text>
                  </View>
                </Card>
              )}

              {/* History header */}
              {referrals.length > 0 && (
                <Text variant="h4" color="primary" className="mb-3">
                  {t('profile.referral_history')}
                </Text>
              )}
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
      {applied ? <SuccessOverlay title={t('profile.referral_applied', { defaultValue: '¡Código aplicado!' })} onDone={showAppliedNotice} /> : null}
    </View>
  );
}
