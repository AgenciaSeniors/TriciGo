import React, { useState, useEffect, useRef } from 'react';
import { View, Pressable, ScrollView } from 'react-native';
import { useLocalSearchParams, router } from 'expo-router';
import {
  useNavigation,
  usePreventRemove,
  type NavigationAction,
  type NavigationProp,
  type ParamListBase,
} from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import Toast from 'react-native-toast-message';
import { Screen } from '@tricigo/ui/Screen';
import { Text } from '@tricigo/ui/Text';
import { Input } from '@tricigo/ui/Input';
import { KeyboardAwareView } from '@tricigo/ui/KeyboardAwareView';
import { Button } from '@tricigo/ui/Button';
import { useTranslation } from '@tricigo/i18n';
import { authService, deviceService, isRateLimitError, isSmsPausedError } from '@tricigo/api';
import {
  formatOtpCountdown,
  isValidOTP,
  otpCountdownLeft,
  otpResendSeconds,
  parseOtpResendWait,
  startOtpCountdown,
  tickOtpCountdown,
  triggerHaptic,
  formatPhoneForDisplay,
} from '@tricigo/utils';
import { colors, darkColors } from '@tricigo/theme';
import { useAuthStore } from '@/stores/auth.store';
import { useThemeStore } from '@/stores/theme.store';
import { getDeviceInfo } from '@/lib/device';
import { otpWaitText } from '@/lib/otpWaitText';

type AnyNavigation = NavigationProp<ParamListBase>;

/**
 * Re-dispatch a removal this screen held back, from the navigator the action is
 * addressed to. The auth guard's `router.replace('/(tabs)')` targets the ROOT
 * stack. Dispatched from this screen it would carry this screen's key as its
 * source, which the root stack does not have, so the replace was dropped and
 * sign-in froze on this screen whenever the auth listener set the user before
 * this screen's own profile read finished (TG-325). From the owning navigator
 * the source is the route that holds the auth group, and the replace applies.
 * Untargeted actions keep the old path.
 */
function forwardToOwningNavigator(navigation: AnyNavigation, action: NavigationAction) {
  const target = action.target;
  if (target && navigation.getState()?.key !== target) {
    let owner = navigation.getParent<AnyNavigation>();
    while (owner && owner.getState()?.key !== target) owner = owner.getParent<AnyNavigation>();
    if (owner) {
      // Drop this screen's source: the owner adds the key of its own route.
      // The spread keeps react-navigation's visited-route marker, so this screen
      // is not asked again for the same action.
      const { source: _source, ...forwarded } = action;
      owner.dispatch(forwarded);
      return;
    }
  }
  navigation.dispatch(action);
}

export default function VerifyOTPScreen() {
  const { t } = useTranslation('common');
  const { phone, wait } = useLocalSearchParams<{ phone: string; wait?: string }>();
  // Opened from the login's offer after a 429: no code was sent just now.
  const openedAfterRateLimit = wait !== undefined;
  const setUser = useAuthStore((s) => s.setUser);
  const resolvedScheme = useThemeStore((s) => s.resolvedScheme);
  const isDark = resolvedScheme === 'dark';
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const navigation = useNavigation<AnyNavigation>();
  // Block back actions during verification, but let auth guards finish sign-in.
  usePreventRemove(loading, ({ data }) => {
    if (!['GO_BACK', 'POP', 'POP_TO_TOP'].includes(data.action.type)) {
      forwardToOwningNavigator(navigation, data.action);
    }
  });
  const [error, setError] = useState('');
  // The resend button counts down to a deadline, not by ticks (JS timers stop in the
  // background, and after a 429 the wait can be hours). It starts with the `wait` param,
  // what was left of the login's 429 when the person tapped "¿Ya te llegó un código?",
  // or with 60 s after a send (no param). A phone clock set back does not make it grow.
  const [countdown, setCountdown] = useState(() => startOtpCountdown(parseOtpResendWait(wait), Date.now()));
  const resendTimer = otpCountdownLeft(countdown);
  const counting = resendTimer > 0;
  const holdResend = (sec: number) => setCountdown(startOtpCountdown(sec, Date.now()));
  // UX: auto-submit guard so we don't fire handleVerify twice if the user
  // pastes then also taps Verify. Same pattern shipped in driver R5.
  const autoVerifiedRef = useRef(false);
  // R-3: once verifyOTP succeeds the single-use code is consumed and the
  // session is set. If the *profile* fetch then fails (transient network),
  // we must NOT re-run verifyOTP (it would fail "invalid code" and strand
  // the user) — this ref lets a retry resume at phase 2 only.
  const sessionEstablishedRef = useRef(false);

  // Use a stable effect that only re-runs when the countdown starts or ends (not on every tick)
  useEffect(() => {
    if (!counting) return;
    const interval = setInterval(() => setCountdown((c) => tickOtpCountdown(c, Date.now())), 1000);
    return () => clearInterval(interval);
  }, [counting]);

  const handleVerify = async () => {
    setError('');

    if (!isValidOTP(code)) {
      setError(t('auth.invalid_otp'));
      return;
    }

    setLoading(true);
    try {
      // Phase 1 — verify the OTP (burns the single-use code + sets the
      // session). Skipped on retry: re-running a consumed code fails with
      // "invalid code" and would strand the user (R-3).
      if (!sessionEstablishedRef.current) {
        await authService.verifyOTP(phone, code);
        sessionEstablishedRef.current = true;
      }
      // Phase 2 — load the profile. The session is already established, so a
      // transient network blip here must NOT be reported as an invalid code.
      // Retry a few times before giving up.
      let user = null;
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          user = await authService.getCurrentUser();
          if (user) break;
        } catch (e) {
          if (attempt === 3) throw e;
        }
        if (attempt < 3) await new Promise((r) => setTimeout(r, attempt * 600));
      }
      if (!user) throw new Error('profile_unavailable');
      setUser(user);
      // Record this device for new-device login detection. Best-effort:
      // never block login on it.
      getDeviceInfo()
        .then((info) => deviceService.registerLoginDevice(info))
        .catch(() => {});
      // Navigation is automatic via auth guard
    } catch (err) {
      if (sessionEstablishedRef.current) {
        // The code was accepted; only the profile fetch failed (network).
        // Tapping Verify again resumes at phase 2 (no OTP re-burn), and the
        // stored session also logs the user in on a cold restart — so they
        // are never permanently stranded.
        setError(t('auth.profile_fetch_retry', { defaultValue: 'Conexión inestable. Toca "Verificar" otra vez.' }));
      } else {
        // Distinguish "expired" from "wrong digits" via the EF's stable reason
        // code (set by authService.verifyOTP) — a generic "algo salió mal" left
        // the user unsure whether to retype or request a new code.
        const reason = (err as { code?: string } | null)?.code;
        setError(
          reason === 'expired'
            ? t('auth.otp_expired', { defaultValue: 'El código expiró. Pide uno nuevo.' })
            : reason === 'invalid'
              ? t('auth.otp_incorrect', { defaultValue: 'Código incorrecto. Revisa los dígitos.' })
              : reason === 'too_many_attempts'
                ? t('auth.otp_too_many', { defaultValue: 'Demasiados intentos. Pide un código nuevo.' })
                : reason === 'account_blocked'
                  ? t('auth.account_blocked')
                  : t('errors.generic'),
        );
      }
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async () => {
    try {
      await authService.sendOTP(phone);
      holdResend(60);
      // A wait or paused-SMS message from an earlier try is no longer true (cross-review R1).
      setError('');
      // UX: silent success used to leave the user wondering whether a new
      // SMS was actually triggered — they'd stare at their inbox. A toast
      // confirms the send and matches driver R5.
      triggerHaptic('light');
      Toast.show({
        type: 'success',
        text1: t('auth.resend_success_title', { defaultValue: 'Código reenviado' }),
        text2: t('auth.resend_success_body', { defaultValue: 'Revisa los mensajes del teléfono.' }),
        visibilityTime: 2500,
      });
    } catch (err) {
      // Rate limited (429): keep the button disabled for the server-provided
      // cooldown and tell the user why, instead of a vague generic error.
      if (isRateLimitError(err)) {
        // The exact wait goes in the error line: a toast shows one line, and "unos minutos"
        // read wrong next to a countdown that can be hours after the day cap.
        holdResend(otpResendSeconds(err.retryAfterSec));
        setError(otpWaitText(t, err));
        Toast.show({
          type: 'error',
          text1: t('auth.otp_rate_limited_title', { defaultValue: 'Demasiados códigos' }),
          visibilityTime: 3000,
        });
      } else if (isSmsPausedError(err)) {
        setError(t('auth.sms_paused_resend'));
      } else {
        setError(t('errors.generic'));
      }
    }
  };

  // Auto-submit when user reaches the 6-digit code (pastes or types the last
  // digit). Mirrors driver R5's auto-verify — eliminates the redundant tap.
  useEffect(() => {
    if (code.length === 6 && !loading && !autoVerifiedRef.current) {
      autoVerifiedRef.current = true;
      handleVerify();
    }
    // Reset guard if user shortens the code (backspace after fail)
    if (code.length < 6) autoVerifiedRef.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);

  // Guard: phone param is required (rendered after hooks to satisfy rules-of-hooks)
  if (!phone) {
    return (
      <Screen bg="white" padded>
        <View className="flex-1 justify-center items-center">
          <Text variant="body" color="error">{t('errors.generic')}</Text>
        </View>
      </Screen>
    );
  }

  return (
    <Screen bg="white" padded={false}>
      {/* Top accent bar */}
      <LinearGradient
        colors={['#FF4D00', '#FF6B2C']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={{ height: 4 }}
      />

      <KeyboardAwareView>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingVertical: 16 }}>
          <View className="px-6">
            {/* Back button */}
            <Pressable
              onPress={() => router.back()}
              disabled={loading}
              accessibilityState={{ disabled: loading }}
              className="flex-row items-center mb-3"
              hitSlop={16}
            >
              <Ionicons name="arrow-back" size={20} color={isDark ? darkColors.text.secondary : colors.neutral[400]} />
              <Text variant="bodySmall" color="secondary" className="ml-1">
                {t('auth.back_to_login', { defaultValue: 'Volver' })}
              </Text>
            </Pressable>

            {/* Shield icon */}
            <View
              className="w-12 h-12 rounded-full items-center justify-center mb-3"
              style={{
                backgroundColor: isDark ? 'rgba(255, 77, 0, 0.15)' : 'rgba(255, 77, 0, 0.08)',
              }}
            >
              <Ionicons name="shield-checkmark-outline" size={26} color={colors.brand.orange} />
            </View>

            <Text variant="h3" className="mb-2">
              {t('auth.otp_title')}
            </Text>
            <Text variant="body" color="secondary" className="mb-2">
              {openedAfterRateLimit
                ? t('auth.otp_subtitle_existing_code', { phone: formatPhoneForDisplay(phone) })
                : t('auth.otp_subtitle', { phone: formatPhoneForDisplay(phone) })}
            </Text>

            {/* Phone number display */}
            <View className="bg-neutral-50 dark:bg-cuban-dark-elev1 rounded-xl px-4 py-2.5 flex-row items-center mb-4 self-start">
              <Ionicons name="call-outline" size={16} color={colors.brand.orange} />
              <Text variant="body" className="ml-2 font-semibold">{formatPhoneForDisplay(phone)}</Text>
            </View>

            <Input
              label={t('auth.otp_placeholder')}
              placeholder="000000"
              keyboardType="number-pad"
              maxLength={6}
              value={code}
              onChangeText={(v) => {
                // UX: clear any stale error the moment the user starts
                // retyping — seeing "Código inválido" while typing the
                // corrected value felt punitive. Pattern from driver R5.
                if (error) setError('');
                setCode(v);
              }}
              leftIcon={<Ionicons name="keypad-outline" size={20} color={isDark ? darkColors.text.secondary : colors.neutral[400]} />}
              autoFocus
            />

            {error ? (
              <Text variant="bodySmall" color="error" className="mb-2">
                {error}
              </Text>
            ) : null}

            <Button
              title={t('auth.verify')}
              onPress={handleVerify}
              loading={loading}
              disabled={code.length !== 6 || loading}
              fullWidth
              size="lg"
            />

            <Button
              title={counting ? `${t('auth.resend_code')} (${formatOtpCountdown(resendTimer)})` : t('auth.resend_code')}
              variant="ghost"
              onPress={handleResend}
              disabled={counting || loading}
              className="mt-4"
              fullWidth
            />
          </View>
        </ScrollView>
      </KeyboardAwareView>
    </Screen>
  );
}
