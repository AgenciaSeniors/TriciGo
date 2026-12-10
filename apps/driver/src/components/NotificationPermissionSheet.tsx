import React, { useEffect, useState, useCallback } from 'react';
import { View, Modal, Pressable, Linking, AppState } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Notifications from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { useTranslation } from '@tricigo/i18n';
import { colors } from '@tricigo/theme';
import { useAuthStore } from '@/stores/auth.store';
import { registerPushTokenForUser } from '@/hooks/useNotifications';

// Driver copy of the rider soft-ask. Push matters most for the driver: ride
// offers arrive as pushes when the app is backgrounded. Re-surfaces at most
// once per RESHOW_INTERVAL_MS while notifications are NOT granted so a driver
// who denied isn't stranded — the OS never re-prompts after the first denial,
// so when permission is already 'denied' the button deep-links to Settings.
const PROMPT_LAST_SHOWN_KEY = '@tricigo/notification_prompt_last_shown';
const RESHOW_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
// A registration that FAILED is not an answer. Until now, saying yes and then
// losing the token — the Cuban 403 from Google Cloud's edge in front of
// exp.host is the case seen in production — cost the same 7 days of silence as
// a dismissal: the person most willing to be reached stayed unreachable for a
// week, with no second chance. Short cooldown for that case only. Not zero
// cooldown: if the block turned out to be permanent the sheet would come back
// on every single launch.
const ERROR_RETRY_INTERVAL_MS = 24 * 60 * 60 * 1000; // 24 hours
// Let the home screen load before the sheet slides up.
const SHOW_DELAY_MS = 1500;

type SheetPermission = 'granted' | 'denied' | 'ask';

/**
 * The permission as this sheet acts on it, or null when it cannot be read.
 * 'denied' gets the Settings text and button: the OS will not ask again.
 * Same logic as the rider's sheet (apps/client); keep the two in step.
 */
async function readPermission(): Promise<SheetPermission | null> {
  try {
    const { status } = await Notifications.getPermissionsAsync();
    if (status === 'granted') return 'granted';
    return status === 'denied' ? 'denied' : 'ask';
  } catch {
    return null;
  }
}

/**
 * Friendly bottom sheet explaining why notifications are needed for drivers.
 * Re-surfaces periodically while permission is not granted (capped to once
 * per 7 days) and routes denied users to system Settings. It reads the
 * permission again right before it appears and whenever the app comes back to
 * the front, so it never shows a state that is no longer true.
 *
 * This sheet is the ONLY unattended path allowed to trigger the OS
 * permission dialog — see registerPushTokenForUser's `promptIfNeeded`.
 * Mount it wherever the driver can understand what they are agreeing to:
 * `context='pending'` while they wait for approval (the payoff is the
 * approval notice itself), `context='active'` once they can take rides.
 */
export function NotificationPermissionSheet({
  context = 'active',
}: {
  context?: 'active' | 'pending';
}) {
  const { t } = useTranslation('common');
  // Rendered inside a transparent RN Modal, which does NOT inherit the app's
  // SafeAreaView — pad the CTAs clear of the home indicator / gesture bar.
  const insets = useSafeAreaInsets();
  const [visible, setVisible] = useState(false);
  const [denied, setDenied] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function check() {
      try {
        const first = await readPermission();
        // Already on — nothing to nudge. Unreadable — stay quiet, as before.
        if (first === null || first === 'granted') return;

        const lastRaw = await AsyncStorage.getItem(PROMPT_LAST_SHOWN_KEY);
        const last = lastRaw ? parseInt(lastRaw, 10) : 0;
        if (last && Number.isFinite(last) && Date.now() - last < RESHOW_INTERVAL_MS) return;

        if (!cancelled) {
          setTimeout(() => {
            if (!cancelled) void show(first);
          }, SHOW_DELAY_MS);
        }
      } catch {
        // Silent — best effort
      }
    }

    // Read the permission again when the delay ends (TG-110). After sign-in
    // useNotificationSetup fires the OS prompt while the permission is
    // undetermined, and the answer can land between the first read and this
    // one: the sheet offered "Activar notificaciones" to a driver who had just
    // tapped "No permitir". A failed re-read keeps what the first read said.
    async function show(first: SheetPermission) {
      const now = (await readPermission()) ?? first;
      // Granted meanwhile: nothing to ask, and a sheet that never appeared
      // leaves its cooldown unspent.
      if (cancelled || now === 'granted') return;
      setDenied(now === 'denied');
      setVisible(true);
    }

    check();
    return () => { cancelled = true; };
  }, []);

  // While the sheet is up the permission can still change behind it: the OS
  // dialog answered after the sheet appeared (it pauses the app while it is on
  // screen), or Settings reached some other way. Re-read every time the app
  // comes back to the front (TG-110), like useNotificationsBlocked.
  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      void readPermission().then((now) => {
        if (cancelled || now === null) return;
        // Closed by the permission, not answered by the driver: the cooldown
        // stays unspent, so a driver who later turns it off is asked again.
        if (now === 'granted') setVisible(false);
        else setDenied(now === 'denied');
      });
    });
    return () => {
      cancelled = true;
      sub.remove();
    };
  }, [visible]);

  /**
   * Stamp the cooldown. `retryAfterMs` is how long until the sheet may
   * surface again, stored by BACKDATING the timestamp rather than adding a
   * second key: the check above needs no change, and a value written by an
   * older build still means exactly what it always meant.
   */
  const markShown = useCallback(async (retryAfterMs: number = RESHOW_INTERVAL_MS) => {
    try {
      const backdate = Math.max(0, RESHOW_INTERVAL_MS - retryAfterMs);
      await AsyncStorage.setItem(PROMPT_LAST_SHOWN_KEY, String(Date.now() - backdate));
    } catch {
      // best-effort
    }
  }, []);

  const handleEnable = useCallback(async () => {
    // Default to the full cooldown. Only a registration that actually failed
    // earns the short one — a dismissal or a refusal is an answer, and
    // re-asking tomorrow would be nagging.
    let retryAfterMs = RESHOW_INTERVAL_MS;
    try {
      const { status } = await Notifications.getPermissionsAsync();
      if (status === 'denied') {
        // Android never re-prompts after a denial; Settings is the only way back.
        await Linking.openSettings();
      } else {
        // This tap is the informed consent the OS dialog was missing, so it
        // may spend the one-shot prompt. Registering here (rather than
        // leaving it to the next foreground retry) means a driver who says
        // yes is reachable immediately, not one app-switch later.
        //
        // Read the id at TAP time, not from the render closure: this sheet
        // surfaces 1500ms after mount and the auth store may still have been
        // hydrating then. The previous code fell back to a bare
        // requestPermissionsAsync() in that window — it asked, stored no
        // token, and then burned the 7-day cooldown below, so a driver who
        // said yes stayed unreachable with no second chance for a week.
        const id = useAuthStore.getState().user?.id;
        if (id) {
          const result = await registerPushTokenForUser(id, { promptIfNeeded: true });
          // 'error' means the driver SAID YES and we still have no token.
          // Come back tomorrow, not next week.
          if (result === 'error') retryAfterMs = ERROR_RETRY_INTERVAL_MS;
        } else {
          const { status: asked } = await Notifications.requestPermissionsAsync();
          // Same shape as an error: permission is on and nothing was stored,
          // because there was no id to store it against.
          if (asked === 'granted') retryAfterMs = ERROR_RETRY_INTERVAL_MS;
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

  if (!visible) return null;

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
        className="bg-white dark:bg-neutral-900 rounded-t-3xl px-6 pt-6"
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
          {t('notifications.driver_permission_title', { defaultValue: 'Activa las notificaciones' })}
        </Text>

        <Text variant="body" color="secondary" className="text-center mb-6 leading-6">
          {denied
            ? t('notifications.driver_permission_body_denied', {
                defaultValue:
                  'Las notificaciones están desactivadas. Actívalas en Ajustes para no perderte las ofertas de viaje, los mensajes del pasajero y tus pagos.',
              })
            : context === 'pending'
              ? t('notifications.driver_permission_body_pending', {
                  defaultValue:
                    'Te avisamos apenas revisemos tu cuenta, y después cada vez que entre una oferta de viaje. Sin spam.',
                })
              : t('notifications.driver_permission_body', {
                  defaultValue:
                    'Te avisamos al instante cuando entra una oferta de viaje, cuando el pasajero te escribe y de tus pagos. Sin spam.',
                })}
        </Text>

        {/* Benefits list */}
        <View className="mb-6 gap-3">
          {[
            context === 'pending'
              ? {
                  icon: 'checkmark-circle-outline' as const,
                  text: t('notifications.driver_benefit_approval', { defaultValue: 'Aviso apenas aprobemos tu cuenta' }),
                }
              : {
                  icon: 'car-outline' as const,
                  text: t('notifications.driver_benefit_offers', { defaultValue: 'Recibir ofertas de viaje al instante' }),
                },
            {
              icon: 'chatbubble-outline' as const,
              text: t('notifications.driver_benefit_chat', { defaultValue: 'Mensajes del pasajero' }),
            },
            {
              icon: 'wallet-outline' as const,
              text: t('notifications.driver_benefit_earnings', { defaultValue: 'Confirmaciones de pagos y recargas' }),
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
            ? t('notifications.open_settings_button', { defaultValue: 'Abrir Ajustes' })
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
