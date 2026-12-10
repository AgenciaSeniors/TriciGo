/**
 * Custom per-km rate — CURRENTLY INERT. Do not add a link to this screen.
 *
 * The screen works and saves `driver_profiles.custom_per_km_rate_cup`, but
 * nothing charges that rate any more:
 *
 * - `accept_ride_v2` reads the column into a variable and then does not use
 *   it. Migration 00377 removed the fare recalculation on accept, because
 *   `estimated_fare_cup` (createRide + the 00299 snapshot) is the contract
 *   with the passenger. Reintroducing that recalculation is explicitly
 *   forbidden — it is what caused passengers to be quoted one price and
 *   charged another.
 * - `find_nearby_vehicles` only projects the column to the client, which
 *   never uses it for an estimate.
 * - `IncomingRideCard` uses it solely as a fallback when
 *   `estimated_fare_cup` is missing or zero, which the snapshot contract
 *   makes effectively unreachable.
 *
 * So a driver who set a rate here would change neither what the passenger
 * pays nor what they themselves are shown. That is why this screen has no
 * inbound navigation, and why an audit (2026-07) deliberately left it that
 * way instead of "fixing" the missing link.
 *
 * To actually revive the feature, the rate has to enter the fare at
 * ESTIMATE time (createRide / the pricing path that feeds the snapshot),
 * not at accept time. Until someone does that, linking this screen would
 * hand drivers a control that does nothing.
 */
import React, { useState, useEffect } from 'react';
import { View, TextInput, ActivityIndicator, useColorScheme } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Screen, SCREEN_EDGES_NO_BOTTOM } from '@tricigo/ui/Screen';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@tricigo/ui/Text';
import { Card } from '@tricigo/ui/Card';
import { Button } from '@tricigo/ui/Button';
import { ProfileScreenHeader } from '@tricigo/ui/ProfileScreenHeader';
import { useTranslation } from '@tricigo/i18n';
import Toast from 'react-native-toast-message';
import { midnightEmber, cubanLight, cubanDark, colors } from '@tricigo/theme';
import { driverService } from '@tricigo/api';
import { formatCUP, triggerHaptic, validateDriverRate } from '@tricigo/utils';
import { useDriverStore } from '@/stores/driver.store';

export default function DriverPricingScreen() {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation('driver');
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const palette = isDark ? cubanDark : cubanLight;
  const driverProfile = useDriverStore((s) => s.profile);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [currentRate, setCurrentRate] = useState<number | null>(null);
  const [defaultRate, setDefaultRate] = useState(100);
  const [maxMultiplier, setMaxMultiplier] = useState(2.0);
  const [exchangeRate, setExchangeRate] = useState(1);
  const [inputValue, setInputValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!driverProfile?.id) return;

    driverService.getCustomRateConfig(driverProfile.id)
      .then((config) => {
        setCurrentRate(config.currentRate);
        setDefaultRate(config.defaultRate);
        setMaxMultiplier(config.maxMultiplier);
        setExchangeRate(config.exchangeRate ?? 1);
        setInputValue(
          config.currentRate != null
            ? String(config.currentRate)
            : String(config.defaultRate),
        );
      })
      .catch(() => setError(t('pricing.error_loading')))
      .finally(() => setLoading(false));
  }, [driverProfile?.id, t]);

  const maxRate = Math.round(defaultRate * maxMultiplier);
  const activeRate = currentRate ?? defaultRate;
  const isCustom = currentRate !== null;

  async function handleSave() {
    if (!driverProfile?.id) return;
    setError(null);
    setSaved(false);

    const numValue = parseInt(inputValue, 10);
    if (isNaN(numValue) || numValue <= 0) {
      setError(t('pricing.error_invalid'));
      return;
    }

    const validation = validateDriverRate(numValue, defaultRate, maxMultiplier);
    if (!validation.valid) {
      setError(
        validation.error === 'below_minimum'
          ? t('pricing.error_below_min', { min: formatCUP(defaultRate) })
          : t('pricing.error_above_max', { max: formatCUP(maxRate) }),
      );
      return;
    }

    setSaving(true);
    try {
      await driverService.updateCustomRate(driverProfile.id, numValue);
      setCurrentRate(numValue);
      setSaved(true);
      triggerHaptic('success');
      Toast.show({
        type: 'success',
        text1: t('pricing.saved_title', { defaultValue: 'Tarifa actualizada' }),
        text2: t('pricing.saved_sub', {
          rate: formatCUP(numValue),
          defaultValue: `${formatCUP(numValue)}/km activa en tu próximo viaje`,
        }),
        visibilityTime: 2500,
      });
      setTimeout(() => setSaved(false), 3000);
    } catch (err) {
      setError(t('pricing.error_saving'));
      Toast.show({ type: 'error', text1: t('pricing.error_saving'), visibilityTime: 2500 });
    } finally {
      setSaving(false);
    }
  }

  // UX: clear error the moment user retypes — old red shouldn't linger
  // while they're fixing the value.
  const handleInputChange = (v: string) => {
    // strip non-digits so paste/autofill behaves
    const digits = v.replace(/[^0-9]/g, '');
    setInputValue(digits);
    if (error) setError(null);
    if (saved) setSaved(false);
  };

  // UX: live preview. Without it the driver types a rate blind — they
  // don't see how their choice affects ride earnings until they've
  // completed a whole ride. A 10km preview at the typed rate is the
  // cheapest way to make the trade-off concrete.
  const previewFor10km = (() => {
    const num = parseInt(inputValue, 10);
    if (isNaN(num) || num <= 0) return null;
    return num * 10;
  })();

  async function handleReset() {
    if (!driverProfile?.id) return;
    setError(null);
    setSaved(false);
    setSaving(true);
    try {
      await driverService.updateCustomRate(driverProfile.id, null);
      setCurrentRate(null);
      setInputValue(String(defaultRate));
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch {
      setError(t('pricing.error_saving'));
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <Screen scroll bg={isDark ? 'dark' : 'white'} statusBarStyle={isDark ? 'light-content' : 'dark-content'} padded edges={SCREEN_EDGES_NO_BOTTOM}>
        <View style={{ flex: 1, backgroundColor: palette.bg.paper, paddingBottom: insets.bottom }} className="items-center justify-center pt-20">
          <ActivityIndicator size="large" color={colors.brand.orange} />
        </View>
      </Screen>
    );
  }

  return (
    <Screen scroll bg={isDark ? 'dark' : 'white'} statusBarStyle={isDark ? 'light-content' : 'dark-content'} padded edges={SCREEN_EDGES_NO_BOTTOM}>
      <View style={{ flex: 1, backgroundColor: palette.bg.paper, paddingBottom: insets.bottom }}>
      <View className="pt-4">
        {/* Header */}
        <ProfileScreenHeader
          title={t('pricing.title')}
          onBack={() => router.back()}
        />

        {/* Explanation */}
        <Card theme="light" variant="filled" padding="md" className="mb-4 bg-white">
          <Text variant="body" color="primary" className="opacity-70 mb-2">
            {t('pricing.explanation')}
          </Text>
          <View className="flex-row justify-between mb-1">
            <Text variant="bodySmall" color="primary" className="opacity-50">
              {t('pricing.default_rate')}
            </Text>
            <Text variant="bodySmall" color="accent">
              {formatCUP(defaultRate)}/km
            </Text>
          </View>
          <View className="flex-row justify-between mb-1">
            <Text variant="bodySmall" color="primary" className="opacity-50">
              {t('pricing.max_rate')}
            </Text>
            <Text variant="bodySmall" color="accent">
              {formatCUP(maxRate)}/km ({maxMultiplier}x)
            </Text>
          </View>
          <View className="flex-row justify-between">
            <Text variant="bodySmall" color="primary" className="opacity-50">
              1 USD = {exchangeRate} CUP
            </Text>
          </View>
        </Card>

        {/* Current rate display */}
        <Card theme="light" variant="filled" padding="md" className="mb-4 bg-white">
          <Text variant="bodySmall" color="primary" className="opacity-50 mb-1">
            {t('pricing.current_rate')}
          </Text>
          <View className="flex-row items-baseline gap-2">
            <Text variant="h2" color="accent">
              {formatCUP(activeRate)}
            </Text>
            <Text variant="bodySmall" color="primary" className="opacity-40">
              /km (~{(activeRate / exchangeRate).toFixed(2)} TRC/km)
            </Text>
          </View>
          {isCustom && (
            <View className="mt-2 bg-primary-900/30 px-3 py-1 rounded-full self-start">
              <Text variant="caption" color="accent">
                {t('pricing.custom_label')}
              </Text>
            </View>
          )}
        </Card>

        {/* Rate input */}
        <Card theme="light" variant="filled" padding="md" className="mb-4 bg-white">
          <Text variant="bodySmall" color="primary" className="opacity-50 mb-2">
            {t('pricing.set_rate')}
          </Text>
          <View className="flex-row items-center gap-3">
            <TextInput
              value={inputValue}
              onChangeText={handleInputChange}
              keyboardType="number-pad"
              placeholder={String(defaultRate)}
              placeholderTextColor={midnightEmber.screen.text.tertiary}
              style={{
                flex: 1,
                backgroundColor: midnightEmber.screen.bg.canvas,
                color: midnightEmber.screen.text.primary,
                borderRadius: 12,
                paddingHorizontal: 16,
                paddingVertical: 14,
                fontSize: 18,
                fontWeight: '700',
                borderWidth: 1,
                borderColor: error ? midnightEmber.state.danger : midnightEmber.screen.line.default,
              }}
            />
            <Text variant="body" color="primary" className="opacity-50">
              CUP/km
            </Text>
          </View>

          {/* Live preview of earnings impact for a 10km reference trip.
               Helps the driver reason about the trade-off concretely. */}
          {previewFor10km !== null && !error && (
            <View className="flex-row items-center gap-1 mt-2">
              <Ionicons name="analytics-outline" size={14} color={midnightEmber.screen.text.secondary} />
              <Text variant="caption" style={{ color: midnightEmber.screen.text.secondary }}>
                {t('pricing.preview_10km', {
                  amount: formatCUP(previewFor10km),
                  defaultValue: `Un viaje de 10 km: ${formatCUP(previewFor10km)}`,
                })}
              </Text>
            </View>
          )}

          {error && (
            <Text variant="caption" style={{ color: midnightEmber.state.danger }} className="mt-2">
              {error}
            </Text>
          )}

          {saved && (
            <View className="flex-row items-center gap-1 mt-2">
              <Ionicons name="checkmark-circle" size={16} color={midnightEmber.state.success} />
              <Text variant="caption" style={{ color: midnightEmber.state.success }}>
                {t('pricing.saved')}
              </Text>
            </View>
          )}
        </Card>

        {/* Action buttons */}
        <Button
          title={saving ? t('pricing.saving') : t('pricing.save')}
          size="lg"
          fullWidth
          onPress={handleSave}
          disabled={saving}
          className="mb-3"
        />

        {isCustom && (
          <Button
            title={t('pricing.reset_default')}
            variant="outline"
            size="lg"
            fullWidth
            onPress={handleReset}
            disabled={saving}
          />
        )}
      </View>
      </View>
    </Screen>
  );
}
