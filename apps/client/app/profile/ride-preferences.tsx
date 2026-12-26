import React, { useState, useEffect, useCallback, useRef } from 'react';
import { View, Pressable, ActivityIndicator, useColorScheme } from 'react-native';
import { Switch } from '@tricigo/ui/Switch';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Screen } from '@tricigo/ui/Screen';
import { Text } from '@tricigo/ui/Text';
import { Card } from '@tricigo/ui/Card';
import { ScreenHeader } from '@tricigo/ui/ScreenHeader';
import { useTranslation } from '@tricigo/i18n';
import { colors, cubanDark, SCREEN_HEADER_TOP } from '@tricigo/theme';
import Toast from 'react-native-toast-message';
import { SkeletonCard } from '@tricigo/ui/Skeleton';
import { customerService } from '@tricigo/api';
import { logger } from '@tricigo/utils';
import { ErrorState } from '@tricigo/ui/ErrorState';
import type { RidePreferences, AccessibilityNeed } from '@tricigo/types';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';

type TemperaturePref = 'cool' | 'warm' | 'no_preference';

const ACCESSIBILITY_OPTIONS: { value: AccessibilityNeed; labelKey: string; descKey: string; icon: string }[] = [
  { value: 'wheelchair', labelKey: 'preferences.a11y_wheelchair', descKey: 'preferences.a11y_wheelchair_desc', icon: 'accessibility-outline' },
  { value: 'hearing_impaired', labelKey: 'preferences.a11y_hearing', descKey: 'preferences.a11y_hearing_desc', icon: 'ear-outline' },
  { value: 'visual_impaired', labelKey: 'preferences.a11y_visual', descKey: 'preferences.a11y_visual_desc', icon: 'eye-off-outline' },
  { value: 'service_animal', labelKey: 'preferences.a11y_service_animal', descKey: 'preferences.a11y_service_animal_desc', icon: 'paw-outline' },
  { value: 'extra_space', labelKey: 'preferences.a11y_extra_space', descKey: 'preferences.a11y_extra_space_desc', icon: 'resize-outline' },
];

const TEMP_OPTIONS: { value: TemperaturePref; labelKey: string; icon: string }[] = [
  { value: 'cool', labelKey: 'preferences.temp_cool', icon: 'snow-outline' },
  { value: 'warm', labelKey: 'preferences.temp_warm', icon: 'sunny-outline' },
  { value: 'no_preference', labelKey: 'preferences.temp_no_preference', icon: 'remove-outline' },
];

// TG-104 R1-03: the header line sits SCREEN_HEADER_TOP below the safe area, as on
// every screen with the shared header.
const HEADER_TOP = { paddingTop: SCREEN_HEADER_TOP } as const;

export default function RidePreferencesScreen() {
  const { t } = useTranslation('common');
  const isDark = useColorScheme() === 'dark';
  // Icons read at 3:1 or more on their card in both themes (TG-101).
  const rowIcon = isDark ? cubanDark.ink.secondary : colors.neutral[600];
  const optionIcon = isDark ? colors.neutral[400] : colors.neutral[500];
  const userId = useAuthStore((s) => s.user?.id);
  const setRidePreferences = useRideStore((s) => s.setRidePreferences);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [profileId, setProfileId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [prefs, setPrefs] = useState<RidePreferences>({});
  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadProfile = useCallback(() => {
    if (!userId) { setLoading(false); return; }
    setLoading(true);
    setLoadError(false);
    customerService.ensureProfile(userId).then(async (profile) => {
      const stored = profile.ride_preferences ?? {};
      // Repair old independent flags before showing or reusing the preferences.
      const normalized = stored.quiet_mode && stored.conversation_ok
        ? { ...stored, conversation_ok: false }
        : stored;
      if (normalized !== stored) {
        await customerService.updateProfile(profile.id, { ride_preferences: normalized });
      }
      setProfileId(profile.id);
      setPrefs(normalized);
      setRidePreferences(normalized);
      setLoading(false);
    }).catch((err) => {
      // Without this the screen rendered the full, fully interactive form
      // with `profileId === null`: every switch flipped, the ride-store draft
      // updated, and `savePrefs` bailed out at its `if (!profileId) return`
      // without saving or saying anything. The preferences looked stored and
      // were gone next session.
      logger.warn('[RidePreferences] Failed to load profile', { error: String(err) });
      setLoadError(true);
      setLoading(false);
    });
  }, [userId, setRidePreferences]);

  useEffect(() => { loadProfile(); }, [loadProfile]);

  useEffect(() => {
    return () => {
      if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    };
  }, []);

  const savePrefs = useCallback((updated: RidePreferences) => {
    setPrefs(updated);
    setRidePreferences(updated);
    if (!profileId) return;

    // Debounce the actual API save to prevent concurrent saves on rapid toggles
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    saveTimeoutRef.current = setTimeout(async () => {
      setSaving(true);
      try {
        await customerService.updateProfile(profileId, { ride_preferences: updated });
      } catch {
        Toast.show({ type: 'error', text1: t('errors.preferences_save_failed') });
      } finally {
        setSaving(false);
      }
    }, 500);
  }, [profileId, setRidePreferences, t]);

  const toggleQuietMode = useCallback(() => {
    savePrefs({
      ...prefs,
      quiet_mode: !prefs.quiet_mode,
      conversation_ok: prefs.quiet_mode ? prefs.conversation_ok : false,
    });
  }, [prefs, savePrefs]);

  const toggleConversation = useCallback(() => {
    savePrefs({
      ...prefs,
      conversation_ok: !prefs.conversation_ok,
      quiet_mode: prefs.conversation_ok ? prefs.quiet_mode : false,
    });
  }, [prefs, savePrefs]);

  const toggleLuggage = useCallback(() => {
    savePrefs({ ...prefs, luggage_trunk: !prefs.luggage_trunk });
  }, [prefs, savePrefs]);

  const toggleAccessibility = useCallback((need: AccessibilityNeed) => {
    const current = prefs.accessibility_needs ?? [];
    const updated = current.includes(need)
      ? current.filter((n) => n !== need)
      : [...current, need];
    savePrefs({ ...prefs, accessibility_needs: updated });
  }, [prefs, savePrefs]);

  const setTemperature = useCallback((temp: TemperaturePref) => {
    savePrefs({ ...prefs, temperature: temp });
  }, [prefs, savePrefs]);

  if (loading) {
    return (
      <Screen style={HEADER_TOP}>
        <ScreenHeader title={t('preferences.title')} onBack={() => router.back()} />
        <View className="flex-1 pt-4">
          <SkeletonCard />
        </View>
      </Screen>
    );
  }

  // No profile means nothing can be saved. Show that instead of a form that
  // accepts every tap and silently discards it.
  if (loadError) {
    return (
      <Screen style={HEADER_TOP}>
        <ScreenHeader title={t('preferences.title')} onBack={() => router.back()} />
        <ErrorState
          title={t('errors.generic_title', { defaultValue: 'Error' })}
          description={t('errors.preferences_load_failed', {
            defaultValue: 'No pudimos cargar tus preferencias. Revisa tu conexión e intenta de nuevo.',
          })}
          onRetry={loadProfile}
        />
      </Screen>
    );
  }

  return (
    <Screen scroll style={HEADER_TOP}>
      <ScreenHeader
        title={t('preferences.title')}
        onBack={() => router.back()}
        rightAction={saving ? <ActivityIndicator size="small" color={colors.primary[500]} /> : undefined}
      />

      <View className="flex-1 pt-4 gap-4">
        <Text variant="bodySmall" color="secondary">{t('preferences.desc')}</Text>

        {/* Quiet Mode */}
        <Card>
          <View className="flex-row items-center justify-between py-1">
            <View className="flex-row items-center gap-3 flex-1">
              <Ionicons name="volume-mute-outline" size={22} color={rowIcon} />
              <View className="flex-1">
                <Text className="text-base font-medium text-neutral-900 dark:text-neutral-100">
                  {t('preferences.quiet_mode')}
                </Text>
                <Text className="text-sm text-neutral-500 dark:text-neutral-400 mt-0.5">
                  {t('preferences.quiet_mode_desc')}
                </Text>
              </View>
            </View>
            <Switch
              value={!!prefs.quiet_mode}
              accessibilityLabel={t('preferences.quiet_mode')}
              onValueChange={toggleQuietMode}
            />
          </View>
        </Card>

        {/* Temperature */}
        <Card>
          <View className="gap-3">
            <View className="flex-row items-center gap-3">
              <Ionicons name="thermometer-outline" size={22} color={rowIcon} />
              <Text className="text-base font-medium text-neutral-900 dark:text-neutral-100">
                {t('preferences.temperature')}
              </Text>
            </View>
            {/* Each as wide as what it holds: a third of 360 cut «Da igual» once chosen. */}
            <View className="flex-row gap-2" style={{ flexWrap: 'wrap' }}>
              {TEMP_OPTIONS.map((opt) => {
                const selected = (prefs.temperature ?? 'no_preference') === opt.value;
                return (
                  <Pressable
                    key={opt.value}
                    onPress={() => setTemperature(opt.value)}
                    accessibilityRole="button"
                    accessibilityLabel={t(opt.labelKey)}
                    accessibilityState={{ selected }}
                  aria-selected={selected}
                    // Dark: the card's own navy with a border, and one step lighter once chosen.
                    style={{
                      flexGrow: 1,
                      borderWidth: selected ? 2 : 1,
                      borderColor: selected ? colors.primary[500] : isDark ? cubanDark.border : colors.neutral[200],
                      backgroundColor: selected ? isDark ? cubanDark.bg.elev2 : colors.primary[50] : isDark ? cubanDark.bg.elev1 : colors.brand.white,
                    }}
                    className={`flex-row items-center justify-center gap-1.5 px-1 py-2.5 rounded-xl border ${
                      selected
                        ? 'bg-primary-50 border-primary-500'
                        : 'bg-white dark:bg-cuban-dark-elev1 border-neutral-200 dark:border-cuban-dark-border'
                    }`}
                  >
                    <Ionicons
                      name={opt.icon as keyof typeof Ionicons.glyphMap}
                      size={16}
                      color={selected ? colors.primary[500] : optionIcon}
                    />
                    <Text
                      className={`text-sm font-medium ${
                        selected ? 'text-primary-600 dark:text-primary-400' : 'text-neutral-600 dark:text-neutral-300'
                      }`}
                    >
                      {t(opt.labelKey)}
                    </Text>
                    {selected && <Ionicons name="checkmark-circle" size={16} color={colors.primary[500]} />}
                  </Pressable>
                );
              })}
            </View>
          </View>
        </Card>

        {/* Conversation OK */}
        <Card>
          <View className="flex-row items-center justify-between py-1">
            <View className="flex-row items-center gap-3 flex-1">
              <Ionicons name="chatbubbles-outline" size={22} color={rowIcon} />
              <View className="flex-1">
                <Text className="text-base font-medium text-neutral-900 dark:text-neutral-100">
                  {t('preferences.conversation_ok')}
                </Text>
                <Text className="text-sm text-neutral-500 dark:text-neutral-400 mt-0.5">
                  {t('preferences.conversation_ok_desc')}
                </Text>
              </View>
            </View>
            <Switch
              value={!!prefs.conversation_ok}
              accessibilityLabel={t('preferences.conversation_ok')}
              onValueChange={toggleConversation}
            />
          </View>
        </Card>

        {/* Luggage / Trunk */}
        <Card>
          <View className="flex-row items-center justify-between py-1">
            <View className="flex-row items-center gap-3 flex-1">
              <Ionicons name="briefcase-outline" size={22} color={rowIcon} />
              <View className="flex-1">
                <Text className="text-base font-medium text-neutral-900 dark:text-neutral-100">
                  {t('preferences.luggage_trunk')}
                </Text>
                <Text className="text-sm text-neutral-500 dark:text-neutral-400 mt-0.5">
                  {t('preferences.luggage_trunk_desc')}
                </Text>
              </View>
            </View>
            <Switch
              value={!!prefs.luggage_trunk}
              accessibilityLabel={t('preferences.luggage_trunk')}
              onValueChange={toggleLuggage}
            />
          </View>
        </Card>

        {/* Accessibility Needs */}
        <Card>
          <View className="gap-3">
            <View className="flex-row items-center gap-3">
              <Ionicons name="accessibility-outline" size={22} color={rowIcon} />
              <View className="flex-1">
                <Text className="text-base font-medium text-neutral-900 dark:text-neutral-100">
                  {t('preferences.accessibility_title')}
                </Text>
                <Text className="text-sm text-neutral-500 dark:text-neutral-400 mt-0.5">
                  {t('preferences.accessibility_desc')}
                </Text>
              </View>
            </View>
            {ACCESSIBILITY_OPTIONS.map((opt) => {
              const selected = (prefs.accessibility_needs ?? []).includes(opt.value);
              return (
                <Pressable
                  key={opt.value}
                  onPress={() => toggleAccessibility(opt.value)}
                  accessibilityRole="button"
                  accessibilityLabel={t(opt.labelKey)}
                  accessibilityState={{ selected }}
                  aria-selected={selected}
                  style={{
                    borderWidth: selected ? 2 : 1,
                    borderColor: selected ? colors.primary[500] : isDark ? cubanDark.border : colors.neutral[200],
                    backgroundColor: selected ? isDark ? cubanDark.bg.elev2 : colors.primary[50] : isDark ? cubanDark.bg.elev1 : colors.brand.white,
                  }}
                  className={`flex-row items-center gap-3 px-3 py-3 rounded-xl border ${
                    selected
                      ? 'bg-primary-50 border-primary-300'
                      : 'bg-white dark:bg-cuban-dark-elev1 border-neutral-200 dark:border-cuban-dark-border'
                  }`}
                >
                  <Ionicons
                    name={opt.icon as keyof typeof Ionicons.glyphMap}
                    size={20}
                    color={selected ? colors.primary[500] : optionIcon}
                  />
                  <View className="flex-1">
                    <Text
                      className={`text-sm font-medium ${
                        selected ? 'text-primary-700 dark:text-primary-400' : 'text-neutral-800 dark:text-neutral-100'
                      }`}
                    >
                      {t(opt.labelKey)}
                    </Text>
                    <Text className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                      {t(opt.descKey)}
                    </Text>
                  </View>
                  <Ionicons
                    name={selected ? 'checkmark-circle' : 'ellipse-outline'}
                    size={22}
                    color={selected ? colors.primary[500] : optionIcon}
                  />
                </Pressable>
              );
            })}
          </View>
        </Card>
      </View>
    </Screen>
  );
}
