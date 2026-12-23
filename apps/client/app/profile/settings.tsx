import React, { useState, useEffect, useCallback, useRef } from 'react';
import { View, Alert, Pressable, Linking } from 'react-native';
import { Switch } from '@tricigo/ui/Switch';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Screen } from '@tricigo/ui/Screen';
import { ScreenHeader } from '@tricigo/ui/ScreenHeader';
import { Button } from '@tricigo/ui/Button';
import { BottomSheet } from '@tricigo/ui/BottomSheet';
import { Text } from '@tricigo/ui/Text';
import { ProfileSection } from '@/components/profile/ProfileSection';
import { ProfileRow } from '@/components/profile/ProfileRow';
import { useTokens } from '@/hooks/useTokens';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import { useNotificationPermission } from '@/hooks/useNotificationPermission';
import { useMapDetail } from '@/hooks/useMapDetail';
import {
  registerPushTokenForUser,
  unregisterPushTokenForUser,
  syncNotifPrefsToDevice,
  readDeviceNotifPrefs,
  type ServerNotifPref,
} from '@/hooks/useNotifications';
import { useTranslation } from '@tricigo/i18n';
import { i18n } from '@tricigo/i18n';
import { notificationService, authService, customerService, isAccountDeletionRefusal } from '@tricigo/api';
import { triggerHaptic, logger } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Toast from 'react-native-toast-message';
import type { Language, PaymentMethod, CustomerProfile } from '@tricigo/types';

const NOTIF_PREF_KEY = '@tricigo/notifications_enabled';

// Only categories a passenger can actually receive. `driver_approval`
// used to be listed here too — it is a driver-only notification, so the
// row let passengers toggle something that was never sent to them.
const NOTIF_CATEGORIES = [
  { key: 'ride_updates', icon: 'car-outline' as const, labelKey: 'profile.notif_rides' },
  { key: 'chat_messages', icon: 'chatbubble-outline' as const, labelKey: 'profile.notif_chat' },
  { key: 'payment_updates', icon: 'wallet-outline' as const, labelKey: 'profile.notif_wallet' },
  { key: 'promotions', icon: 'gift-outline' as const, labelKey: 'profile.notif_promos' },
] as const satisfies readonly { key: ServerNotifPref; icon: string; labelKey: string }[];

// Each language is listed in its own name, so a rider who landed in the wrong
// one by mistake can still find theirs.
const LANGUAGE_OPTIONS: { code: Language; nativeName: string }[] = [
  { code: 'es', nativeName: 'Español' },
  { code: 'en', nativeName: 'English' },
  { code: 'pt', nativeName: 'Português' },
];
const PAYMENT_OPTIONS: PaymentMethod[] = ['cash', 'tricicoin', 'mixed'];

export default function SettingsScreen() {
  const { t } = useTranslation('common');
  const { mapDetail, setMapDetail } = useMapDetail();
  const tokens = useTokens();
  const user = useAuthStore((s) => s.user);
  const userId = user?.id;
  const reset = useAuthStore((s) => s.reset);
  const setUser = useAuthStore((s) => s.setUser);
  // What the rider chose. The phone can still block them: the switch shows both.
  const [notificationsEnabled, setNotificationsEnabled] = useState(true);
  const phonePermission = useNotificationPermission();
  const notificationsOn = notificationsEnabled && !phonePermission.blocked;
  // Keyed by `notification_preferences` column, so a typo in a category
  // key fails to compile instead of silently never matching.
  const [categoryPrefs, setCategoryPrefs] = useState<Partial<Record<ServerNotifPref, boolean>>>({});
  const [smsEnabled, setSmsEnabled] = useState(false);
  const [smsLoading, setSmsLoading] = useState(false);
  // Optimistic override for the marketing-consent switch while a save is in
  // flight; null = show what the profile in the store says.
  const [marketingPending, setMarketingPending] = useState<boolean | null>(null);
  // `undefined` = cached profile or a DB without the column: hide the row.
  const showMarketingRow = !!user && user.marketing_opt_in !== undefined;
  const marketingEnabled = marketingPending ?? (user?.marketing_opt_in === true);
  const [customerProfile, setCustomerProfile] = useState<CustomerProfile | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const currentLang = (i18n.language ?? 'es') as Language;
  // Bumped on every category toggle; a load that started before the bump
  // discards its result instead of overwriting the user's choice.
  const prefsGenerationRef = useRef(0);
  const categorySavesRef = useRef(new Map<ServerNotifPref, {
    latest: number;
    pending: Map<number, boolean>;
    confirmed: number;
    value: boolean;
  }>());

  const loadSettings = useCallback(() => {
    // Load master toggle
    AsyncStorage.getItem(NOTIF_PREF_KEY).then((val) => {
      if (val !== null) setNotificationsEnabled(val === 'true');
    }).catch(() => {});

    // Snapshot the toggle generation for this load. `loadSettings` runs on
    // mount AND on every focus/foreground (useRefreshOnFocus), so a server
    // response can land after the user has already flipped a switch. Without
    // this guard the stale response overwrote both the UI and the device key,
    // silently undoing the change — and on a slow connection that window is
    // seconds wide, not milliseconds.
    const generation = prefsGenerationRef.current;

    // Paint the switches from the on-device values first. Those are what
    // actually gate delivery, and they're available immediately — before
    // this, the switches rendered "on" for everything until the server
    // replied, briefly lying to a user who had turned something off.
    readDeviceNotifPrefs().then((devicePrefs) => {
      if (prefsGenerationRef.current !== generation) return;
      setCategoryPrefs(devicePrefs);
    }).catch(() => {});

    // Load category preferences from server
    if (userId) {
      notificationService.getPreferences(userId).then((prefs) => {
        if (!prefs) return;
        // The user touched a switch while this was in flight — their choice
        // is newer than this response. Dropping it is the only safe option:
        // applying it would revert them, and merging per-key would still
        // race on the key they just changed.
        if (prefsGenerationRef.current !== generation) return;

        const next = {
          ride_updates: prefs.ride_updates,
          chat_messages: prefs.chat_messages,
          payment_updates: prefs.payment_updates,
          promotions: prefs.promotions,
        };
        for (const { key } of NOTIF_CATEGORIES) {
          categorySavesRef.current.set(key, {
            latest: 0, pending: new Map(), confirmed: 0, value: next[key] !== false,
          });
        }
        setCategoryPrefs(next);
        // The server is the cross-device source of truth, but the
        // handler only reads AsyncStorage — mirror it down, otherwise a
        // preference set on the web never takes effect on this phone.
        syncNotifPrefsToDevice(next);
      }).catch(() => {
        // Offline / RPC failure: the device values loaded above stay in
        // force, so the last known preferences still apply.
      });

      // Load SMS preference from server
      notificationService.getSmsPreference(userId).then(setSmsEnabled).catch(() => {});

      // Load customer profile (default payment method lives here, not on auth user)
      customerService.ensureProfile(userId).then((cp) => {
        setCustomerProfile(cp);
        setPaymentMethod(cp.default_payment_method);
      }).catch((err) => logger.warn('[Settings] Failed to load customer profile:', err));
    }
  }, [userId]);

  useEffect(() => { loadSettings(); }, [loadSettings]);

  // Stale-on-mount: re-read prefs / payment method / SMS on focus + foreground
  // (so a change from another device or admin sync shows without a restart).
  useRefreshOnFocus(loadSettings);

  // QA R2-13: a tap used to switch straight to the next language, so a rider
  // who only wanted to see the options was left in another language.
  const [languageSheetVisible, setLanguageSheetVisible] = useState(false);

  const selectLanguage = async (next: Language) => {
    setLanguageSheetVisible(false);
    if (next === currentLang) return;
    triggerHaptic('light');
    // Apply locally first so the UI reacts instantly even on slow networks.
    i18n.changeLanguage(next);
    // Persist locally so the choice survives an app restart — app-providers reads
    // `tricigo_language` on boot (the server `preferred_language` below is for
    // cross-device sync but was never read back, so the choice used to reset to
    // the device locale on every relaunch).
    AsyncStorage.setItem('tricigo_language', next).catch(() => {});
    if (!user) return;
    try {
      const updated = await authService.updateProfile(user.id, { preferred_language: next });
      setUser(updated);
    } catch (err) {
      logger.warn('[Settings] Failed to persist language:', { error: String(err) });
    }
  };

  // QA R8-06: a tap used to switch to the next method, so a rider who only
  // wanted to see the options changed their default without meaning to.
  const [paymentSheetVisible, setPaymentSheetVisible] = useState(false);

  const paymentOptionLabel = (method: PaymentMethod) =>
    method === 'cash'
      ? t('profile.payment_cash')
      : method === 'tricicoin'
        ? t('profile.payment_tricicoin')
        : t('profile.payment_mixed');

  // One save at a time: a second choice while the first is in flight could
  // leave the screen showing one method and the server another.
  const paymentSaving = useRef(false);

  const selectPaymentMethod = async (next: PaymentMethod) => {
    setPaymentSheetVisible(false);
    if (!customerProfile || next === paymentMethod || paymentSaving.current) return;
    triggerHaptic('light');
    const previous = paymentMethod;
    paymentSaving.current = true;
    // Optimistic update
    setPaymentMethod(next);
    try {
      await customerService.updateProfile(customerProfile.id, { default_payment_method: next });
    } catch (err) {
      // Revert on error, and say so: the row would otherwise flip back silently.
      setPaymentMethod(previous);
      Toast.show({ type: 'error', text1: t('errors.preferences_save_failed') });
      logger.warn('[Settings] Failed to update payment method:', { error: String(err) });
    } finally {
      paymentSaving.current = false;
    }
  };

  const paymentLabel = paymentOptionLabel(paymentMethod);

  const openPhoneSettings = () => {
    Linking.openSettings().catch(() => { /* no Settings intent */ });
  };

  const handleNotificationToggle = async (enabled: boolean) => {
    setNotificationsEnabled(enabled);
    await AsyncStorage.setItem(NOTIF_PREF_KEY, String(enabled)).catch(() => {});

    if (!userId) return;

    if (!enabled) {
      try {
        // Also tells useNotificationSetup that the token is gone, so switching
        // back on and allowing them in system Settings registers it again.
        await unregisterPushTokenForUser(userId);
      } catch {
        /* best-effort */
      }
      return;
    }

    // Turning the switch back ON must re-register the token: the OFF
    // branch above deleted it server-side. Writing AsyncStorage alone
    // left the server with no token — and no way to reach the user —
    // until the next cold start, while the switch showed "on".
    //
    // promptIfNeeded: flipping this switch IS the user asking for
    // notifications, so it is one of the few callers allowed to spend
    // the one-shot OS prompt.
    const result = await registerPushTokenForUser(userId, { promptIfNeeded: true });

    // The system question may have changed it.
    await phonePermission.recheck();

    if (result === 'denied') {
      // The phone blocks them, and the switch shows it. The choice stays saved:
      // coming back from system Settings with the permission is then enough.
      Alert.alert(
        t('profile.notif_permission_title', { defaultValue: 'Notificaciones bloqueadas' }),
        // Not profile.notif_permission_msg: the driver app shows that key with
        // its own text, about ride offers (TG-92).
        t('profile.notif_permission_msg_rider', {
          defaultValue:
            'Tu teléfono tiene las notificaciones de TriciGo desactivadas. Actívalas desde los ajustes del sistema para volver a recibirlas.',
        }),
        [
          { text: t('cancel', { defaultValue: 'Cancelar' }), style: 'cancel' },
          {
            text: t('notifications.open_settings_button', { defaultValue: 'Abrir Ajustes' }),
            onPress: openPhoneSettings,
          },
        ],
      );
    }
    // 'error' is transient (network, Expo token service). Leave the
    // switch on: useNotificationSetup retries on the next foreground.
  };

  const handleMarketingToggle = async (enabled: boolean) => {
    if (!user) return;
    setMarketingPending(enabled);
    try {
      const updated = await authService.setMarketingOptIn(user.id, enabled, 'settings');
      if (updated) setUser(updated);
    } catch (err) {
      // Same feedback as the SMS switch: it flips back. Clearing the
      // override below shows the stored value again.
      logger.warn('[Settings] Failed to update marketing consent:', { error: String(err) });
    } finally {
      setMarketingPending(null);
    }
  };

  const handleCategoryToggle = useCallback(async (key: ServerNotifPref, enabled: boolean) => {
    // Invalidate any load already in flight — its data predates this choice.
    prefsGenerationRef.current += 1;
    const saves = categorySavesRef.current;
    const save = saves.get(key) ?? {
      latest: 0, pending: new Map<number, boolean>(), confirmed: 0, value: categoryPrefs[key] !== false,
    };
    saves.set(key, save);
    const request = ++save.latest;
    if (userId) save.pending.set(request, enabled);
    setCategoryPrefs((prev) => ({ ...prev, [key]: enabled }));

    // Write the on-device key first: it is the one the notification
    // handler consults, so this is what makes the toggle do anything at
    // all. The server write below is for cross-device sync (and for the
    // server-side filtering that will consume the same columns).
    await syncNotifPrefsToDevice({ [key]: enabled });

    if (!userId) return;
    try {
      await notificationService.updatePreferences(userId, { [key]: enabled });
      if (request > save.confirmed) {
        save.confirmed = request;
        save.value = enabled;
      }
    } catch {
      // A failed request drops out of the choices below.
    }
    save.pending.delete(request);
    if (saves.get(key) !== save || request < save.confirmed) return;

    // Map iterates in tap order. Only pending choices after the newest
    // confirmation can still win, and a newer pending tap already owns the UI.
    let value = save.value;
    for (const [id, choice] of save.pending) {
      if (id > request) return;
      if (id > save.confirmed) value = choice;
    }
    setCategoryPrefs((prev) => ({ ...prev, [key]: value }));
    await syncNotifPrefsToDevice({ [key]: value });
  }, [categoryPrefs, userId]);

  const languageLabel =
    currentLang === 'es' ? t('profile.spanish') : currentLang === 'en' ? t('profile.english') : t('profile.portuguese', { defaultValue: 'Portugués' });

  // Each switch's explanation, shown under its label and read as its hint (TG-335).
  const notifPhoneOffText = phonePermission.blocked ? t('profile.notif_phone_off') : undefined;
  const mapDetailText = t('profile.map_detail_desc');
  const smsText = t('profile.notif_sms_desc');
  const marketingText = t('profile.marketing_settings_subtitle', {
    defaultValue: 'Las campañas de TriciGo con promociones y novedades',
  });

  return (
    <Screen scroll bg="cuban" padded>
      <View className="pt-4">
        <ScreenHeader title={t('profile.settings_title')} onBack={() => router.back()} />

        <View style={{ height: 12 }} />

        {/* General — language + payment. Dark-mode toggle lives in Profile. */}
        <ProfileSection title={t('profile.section_general', { defaultValue: 'General' })}>
          <ProfileRow
            icon="language-outline"
            tint="#3B82F6"
            label={t('profile.preferred_language')}
            subtitle={t('profile.preferred_language_desc')}
            value={languageLabel}
            onPress={() => setLanguageSheetVisible(true)}
          />
          <ProfileRow
            icon="card-outline"
            tint="#22C55E"
            label={t('profile.payment_method')}
            value={paymentLabel}
            onPress={customerProfile ? () => setPaymentSheetVisible(true) : undefined}
            isLast
          />
        </ProfileSection>

        {/* Notifications */}
        <ProfileSection title={t('profile.notifications_toggle')}>
          <ProfileRow
            icon="notifications-outline"
            tint="#F59E0B"
            label={t('profile.notifications_toggle')}
            subtitle={notifPhoneOffText}
            isLast={!notificationsOn}
            right={
              <Switch
                value={notificationsOn}
                onValueChange={handleNotificationToggle}
                accessibilityLabel={t('profile.notifications_toggle')}
                accessibilityHint={notifPhoneOffText}
              />
            }
          />
          {phonePermission.blocked && (
            <View style={{ paddingHorizontal: 14, paddingBottom: 14 }}>
              <Button
                title={
                  phonePermission.canAsk
                    ? t('notifications.enable_button', { defaultValue: 'Activar notificaciones' })
                    : t('notifications.open_settings_button', { defaultValue: 'Abrir Ajustes' })
                }
                variant="outline"
                size="sm"
                onPress={phonePermission.canAsk ? () => void handleNotificationToggle(true) : openPhoneSettings}
              />
            </View>
          )}
          {notificationsOn && (
            <Text variant="caption" style={{ color: tokens.ink.secondary, paddingHorizontal: 16, paddingVertical: 8 }}>
              {t('profile.notif_account_hint')}
            </Text>
          )}
          {notificationsOn &&
            NOTIF_CATEGORIES.map((cat, idx) => (
              <ProfileRow
                key={cat.key}
                icon={cat.icon}
                tint={tokens.ink.secondary}
                label={t(cat.labelKey)}
                isLast={idx === NOTIF_CATEGORIES.length - 1}
                right={
                  <Switch
                    value={categoryPrefs[cat.key] !== false}
                    onValueChange={(v) => handleCategoryToggle(cat.key, v)}
                    accessibilityLabel={t(cat.labelKey)}
                  />
                }
              />
            ))}
        </ProfileSection>

        {/* Map detail */}
        <ProfileSection>
          <ProfileRow
            icon="business-outline"
            tint="#FF4D00"
            label={t('profile.map_detail')}
            subtitle={mapDetailText}
            isLast
            right={
              <Switch
                value={mapDetail}
                onValueChange={setMapDetail}
                accessibilityLabel={t('profile.map_detail')}
                accessibilityHint={mapDetailText}
              />
            }
          />
        </ProfileSection>

        {/* SMS alerts */}
        <ProfileSection>
          <ProfileRow
            icon="chatbubble-ellipses-outline"
            tint="#FF4D00"
            label={t('profile.notif_sms')}
            subtitle={smsText}
            isLast={!showMarketingRow}
            right={
              <Switch
                value={smsEnabled}
                disabled={smsLoading}
                accessibilityLabel={t('profile.notif_sms')}
                accessibilityHint={smsText}
                onValueChange={async (enabled) => {
                  if (!userId) return;
                  setSmsEnabled(enabled);
                  setSmsLoading(true);
                  try {
                    await notificationService.updateSmsPreference(userId, enabled);
                  } catch {
                    setSmsEnabled(!enabled); // revert on error
                  } finally {
                    setSmsLoading(false);
                  }
                }}
              />
            }
          />
          {/* Marketing consent: only the campaign emails read it (TG-93) */}
          {showMarketingRow && (
            <ProfileRow
              icon="megaphone-outline"
              tint="#FF4D00"
              label={t('profile.marketing_settings_title', { defaultValue: 'Novedades por correo' })}
              subtitle={marketingText}
              isLast
              right={
                <Switch
                  value={marketingEnabled}
                  disabled={marketingPending !== null}
                  accessibilityLabel={t('profile.marketing_settings_title', { defaultValue: 'Novedades por correo' })}
                  accessibilityHint={marketingText}
                  onValueChange={handleMarketingToggle}
                />
              }
            />
          )}
        </ProfileSection>

        {/* Privacy & safety */}
        <ProfileSection title={t('profile.section_privacy', { defaultValue: 'Privacidad y seguridad' })}>
          <ProfileRow
            icon="ban-outline"
            tint="#EF4444"
            label={t('block.blocked_users', { defaultValue: 'Usuarios bloqueados' })}
            onPress={() => router.push('/profile/blocked-users')}
            isLast
          />
        </ProfileSection>

        {/* Danger zone — delete account */}
        <ProfileSection title={t('profile.danger_zone', { defaultValue: 'Zona de peligro' })} marginBottom={32}>
          <ProfileRow
            icon="warning-outline"
            destructive
            label={t('profile.delete_account', { defaultValue: 'Eliminar cuenta' })}
            subtitle={t('profile.delete_account_desc', {
              defaultValue:
                'Esta acción es inmediata e irreversible. Se eliminarán permanentemente tu cuenta, perfil y saldo. El historial de viajes se conserva anonimizado por requisitos de auditoría financiera.',
            })}
            isLast
            onPress={() => {
              Alert.alert(
                t('profile.delete_account_confirm_title', { defaultValue: '¿Eliminar cuenta?' }),
                t('profile.delete_account_confirm_msg', {
                  defaultValue:
                    'Esta acción no se puede deshacer. Se eliminarán inmediatamente tu cuenta, perfil y saldo. El historial de viajes se anonimiza (no se borra) para cumplir con la normativa de auditoría financiera.',
                }),
                [
                  { text: t('cancel', { defaultValue: 'Cancelar' }), style: 'cancel' },
                  {
                    text: t('profile.delete_account', { defaultValue: 'Eliminar cuenta' }),
                    style: 'destructive',
                    onPress: async () => {
                      // BUG-Store-Readiness-Client: hard-delete via edge function
                      // derives user_id from JWT — no userId param needed.
                      try {
                        await authService.deleteAccount();
                        reset();
                      } catch (err) {
                        // A refusal (ride in progress, open report, debt...) carries
                        // the server's Spanish text: show it instead of the generic one.
                        Alert.alert(
                          t('errors.generic_title', { defaultValue: 'Error' }),
                          isAccountDeletionRefusal(err)
                            ? err.message
                            : t('profile.delete_account_error', { defaultValue: 'No se pudo eliminar la cuenta. Intenta de nuevo más tarde.' }),
                        );
                      }
                    },
                  },
                ],
              );
            }}
          />
        </ProfileSection>
      </View>

      <BottomSheet visible={languageSheetVisible} onClose={() => setLanguageSheetVisible(false)}>
        <Text variant="h4" className="mb-3">{t('profile.preferred_language')}</Text>
        <View accessibilityRole="radiogroup">
          {LANGUAGE_OPTIONS.map(({ code, nativeName }) => {
            const selected = code === currentLang;
            return (
              <Pressable
                key={code}
                onPress={() => { void selectLanguage(code); }}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected }}
                accessibilityLabel={nativeName}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  minHeight: 48,
                  paddingHorizontal: 4,
                  borderBottomWidth: code === 'pt' ? 0 : 1,
                  borderBottomColor: tokens.line,
                }}
              >
                <Text variant="body" style={{ fontWeight: selected ? '600' : '400' }}>{nativeName}</Text>
                {selected && <Ionicons name="checkmark" size={20} color={tokens.accent.orange} />}
              </Pressable>
            );
          })}
        </View>
      </BottomSheet>

      <BottomSheet visible={paymentSheetVisible} onClose={() => setPaymentSheetVisible(false)}>
        <Text variant="h4" className="mb-3">{t('profile.payment_method')}</Text>
        <View accessibilityRole="radiogroup">
          {PAYMENT_OPTIONS.map((method, i) => {
            const selected = method === paymentMethod;
            const label = paymentOptionLabel(method);
            return (
              <Pressable
                key={method}
                onPress={() => { void selectPaymentMethod(method); }}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected }}
                accessibilityLabel={label}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  minHeight: 48,
                  paddingHorizontal: 4,
                  borderBottomWidth: i === PAYMENT_OPTIONS.length - 1 ? 0 : 1,
                  borderBottomColor: tokens.line,
                }}
              >
                <Text variant="body" style={{ fontWeight: selected ? '600' : '400' }}>{label}</Text>
                {selected && <Ionicons name="checkmark" size={20} color={tokens.accent.orange} />}
              </Pressable>
            );
          })}
        </View>
      </BottomSheet>
    </Screen>
  );
}
