import React, { useEffect, useState, useCallback } from 'react';
import { View, Modal, Pressable, Linking } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Notifications from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { useOpeningCovers } from '@tricigo/ui/motion';
import { useTranslation } from '@tricigo/i18n';
import { colors } from '@tricigo/theme';
import { isPushSheetDue, PUSH_SHEET_RESHOW_MS } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import { readPushPermission } from '@/lib/pushPermission';
import { registerForPushNotifications } from '@/services/push.service';
import { registerPushTokenForUser, switchNotificationsOn } from '@/hooks/useNotifications';

// Timestamp (ms) of the last answer to the soft-ask. While notifications are
// NOT granted it comes back when isPushSheetDue says so: the next day if the
// system never asked, after 7 days if it did. Once the system asked, the way
// back is system Settings, so the primary button deep-links there instead of
// firing a silent no-op requestPermissions().
const PROMPT_LAST_SHOWN_KEY = '@tricigo/notification_prompt_last_shown';
// A registration that FAILED is not an answer. Until now, saying yes and then
// losing the token — the Cuban 403 from Google Cloud's edge in front of
// exp.host is the case seen in production — cost the same 7 days of silence as
// a dismissal: the person most willing to be reached stayed unreachable for a
// week, with no second chance. Short cooldown for that case only. Not zero
// cooldown: if the block turned out to be permanent the sheet would come back
// on every single launch.
const ERROR_RETRY_INTERVAL_MS = 24 * 60 * 60 * 1000; // 24 hours

// Lets other screens (the Moto Deportiva "Avísame" button) open this sheet on
// demand when the OS will not ask again. The sheet stays the only owner of the
// Settings deep-link and of the cooldown.
const openRequestListeners = new Set<() => void>();
export function requestNotificationPermissionSheet(): void {
  openRequestListeners.forEach((fn) => fn());
}

/**
 * Friendly bottom sheet explaining why notifications are needed. Re-surfaces
 * while permission is not granted (see isPushSheetDue) and routes whoever
 * already answered the system to its Settings.
 */
export function NotificationPermissionSheet({ autoPrompt = true }: { autoPrompt?: boolean } = {}) {
  const { t } = useTranslation('common');
  // Rendered inside a transparent RN Modal, which does NOT inherit the app's
  // SafeAreaView — pad the CTAs clear of the home indicator / gesture bar.
  const insets = useSafeAreaInsets();
  const [visible, setVisible] = useState(false);
  // A Modal is its own window: it would come up over the opening of the app.
  const openingCovers = useOpeningCovers();
  const [denied, setDenied] = useState(false);

  useEffect(() => {
    const open = () => {
      readPushPermission()
        .catch(() => 'denied' as const)
        .then((state) => {
          setDenied(state !== 'never_asked');
          setVisible(true);
        });
    };
    openRequestListeners.add(open);
    return () => { openRequestListeners.delete(open); };
  }, []);

  useEffect(() => {
    // On-demand mounts (the booking selection) never prompt by themselves.
    if (!autoPrompt) return;
    let cancelled = false;

    async function check() {
      try {
        const state = await readPushPermission();
        if (!isPushSheetDue(state, await AsyncStorage.getItem(PROMPT_LAST_SHOWN_KEY))) return;

        if (!cancelled) {
          setDenied(state !== 'never_asked');
          // Show after a short delay (let the home screen load first)
          setTimeout(() => {
            if (!cancelled) setVisible(true);
          }, 1500);
        }
      } catch {
        // Silent — best effort
      }
    }

    check();
    return () => { cancelled = true; };
  }, [autoPrompt]);

  /**
   * Stamp the cooldown. `retryAfterMs` is how long until the sheet may
   * surface again, stored by BACKDATING the timestamp rather than adding a
   * second key: the check above needs no change, and a value written by an
   * older build still means exactly what it always meant.
   */
  const markShown = useCallback(async (retryAfterMs: number = PUSH_SHEET_RESHOW_MS) => {
    try {
      const backdate = Math.max(0, PUSH_SHEET_RESHOW_MS - retryAfterMs);
      await AsyncStorage.setItem(PROMPT_LAST_SHOWN_KEY, String(Date.now() - backdate));
    } catch {
      // best-effort
    }
  }, []);

  const handleEnable = useCallback(async () => {
    // Default to the full cooldown. Only a registration that actually failed
    // earns the short one — a dismissal or a refusal is an answer, and
    // re-asking tomorrow would be nagging.
    let retryAfterMs = PUSH_SHEET_RESHOW_MS;
    try {
      // "Activar" turns the app's switch on too, in case the rider had turned
      // it off: with it off, the token is not kept.
      await switchNotificationsOn();
      // Re-read status fresh: if the OS already denied us, requestPermissions
      // is a silent no-op, so the only way back is system Settings.
      const state = await readPushPermission();
      if (state === 'denied' || state === 'blocked') {
        await Linking.openSettings();
      } else {
        // This tap is the informed consent the OS dialog was missing, so it
        // may spend the one-shot prompt. Registering here (rather than
        // leaving it to the next foreground retry) also mints the token and
        // creates the Android channel in the same breath, so someone who says
        // yes is reachable immediately — not one cold start later, silent in
        // the meantime because the channel was missing.
        //
        // Read the id at TAP time, not from the render closure: this sheet
        // surfaces 1500ms after mount and the auth store may still have been
        // hydrating then. registerPushTokenForUser is the instrumented path —
        // it retries the Expo round-trip and reports WHY it failed, which is
        // the whole difference between a 24-hour and a 7-day cooldown.
        const id = useAuthStore.getState().user?.id;
        if (id) {
          const result = await registerPushTokenForUser(id, { promptIfNeeded: true });
          // If the system has still not asked, the plain stamp already means tomorrow.
          if (result === 'error' && (await readPushPermission()) !== 'never_asked') {
            retryAfterMs = ERROR_RETRY_INTERVAL_MS;
          }
        } else {
          // Store not hydrated yet. push.service resolves the user from the
          // session instead, so the tap is never wasted — it just cannot say
          // why it failed. Hence the re-read: permission granted and still no
          // token is exactly the failure the short cooldown exists for.
          const token = await registerForPushNotifications({ promptIfNeeded: true });
          if (!token) {
            const after = await Notifications.getPermissionsAsync();
            if (after.status === 'granted') retryAfterMs = ERROR_RETRY_INTERVAL_MS;
          }
        }
      }
    } catch {
      // User may deny / Settings may fail to open — that's fine
    }
    await markShown(retryAfterMs);
    setVisible(false);
  }, [markShown]);

  const handleDismiss = useCallback(async () => {
    await markShown();
    setVisible(false);
  }, [markShown]);

  if (!visible || openingCovers) return null;

  return (
    <Modal
      transparent
      animationType="slide"
      visible={visible}
      onRequestClose={handleDismiss}
    >
      {/* Backdrop */}
      <Pressable
        className="flex-1 bg-black/40"
        onPress={handleDismiss}
      />

      {/* Bottom sheet */}
      <View
        className="bg-white dark:bg-cuban-dark-paper rounded-t-3xl px-6 pt-6"
        style={{ paddingBottom: Math.max(insets.bottom, 16) + 24 }}
      >
        {/* Handle */}
        <View className="w-10 h-1 bg-neutral-200 rounded-full self-center mb-6" />

        {/* Bell icon */}
        <View
          className="w-16 h-16 rounded-full items-center justify-center self-center mb-4"
          style={{ backgroundColor: 'rgba(255, 77, 0, 0.08)' }}
        >
          <Ionicons name="notifications-outline" size={32} color={colors.brand.orange} />
        </View>

        <Text variant="h4" className="text-center mb-2">
          {t('notifications.permission_title', { defaultValue: 'Notificaciones' })}
        </Text>

        <Text variant="body" color="secondary" className="text-center mb-6 leading-6">
          {denied
            ? t('notifications.permission_body_denied', {
                defaultValue:
                  'Las notificaciones están desactivadas. Actívalas en Ajustes para enterarte cuando un conductor acepte tu viaje, llegue al punto de recogida, y cuando recibas mensajes.',
              })
            : t('notifications.permission_body', {
                defaultValue:
                  'Te avisaremos cuando un conductor acepte tu viaje, llegue al punto de recogida, y cuando recibas mensajes. No enviaremos spam.',
              })}
        </Text>

        {/* Benefits list */}
        <View className="mb-6 gap-3">
          {[
            {
              icon: 'car-outline' as const,
              text: t('notifications.benefit_ride', { defaultValue: 'Saber cuándo tu conductor está en camino' }),
            },
            {
              icon: 'chatbubble-outline' as const,
              text: t('notifications.benefit_chat', { defaultValue: 'Recibir mensajes del conductor' }),
            },
            {
              icon: 'wallet-outline' as const,
              text: t('notifications.benefit_wallet', { defaultValue: 'Confirmaciones de pagos y recargas' }),
            },
          ].map((item) => (
            <View key={item.icon} className="flex-row items-center gap-3">
              <View
                className="w-8 h-8 rounded-full items-center justify-center"
                style={{ backgroundColor: 'rgba(255, 77, 0, 0.06)' }}
              >
                <Ionicons name={item.icon} size={16} color={colors.brand.orange} />
              </View>
              <Text variant="bodySmall" className="flex-1">{item.text}</Text>
            </View>
          ))}
        </View>

        <Button
          title={denied
            ? t('notifications.open_settings_button', { defaultValue: 'Abrir Configuración' })
            : t('notifications.enable_button', { defaultValue: 'Activar notificaciones' })}
          onPress={handleEnable}
          fullWidth
          size="lg"
        />

        <Button
          title={t('notifications.skip_button', { defaultValue: 'Ahora no' })}
          variant="ghost"
          onPress={handleDismiss}
          fullWidth
          className="mt-2"
        />
      </View>
    </Modal>
  );
}
