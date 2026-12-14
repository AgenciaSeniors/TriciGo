import React, { useState, useEffect } from 'react';
import { View, KeyboardAvoidingView, Platform, Alert, Pressable, Modal } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import Toast from 'react-native-toast-message';
import { Screen } from '@tricigo/ui/Screen';
import { Text } from '@tricigo/ui/Text';
import { Input } from '@tricigo/ui/Input';
import { PhoneCountrySwitch } from '@tricigo/ui/PhoneCountrySwitch';
import { Button } from '@tricigo/ui/Button';
import { useTranslation } from '@tricigo/i18n';
import { authService, isRateLimitError, isSmsPausedError } from '@tricigo/api';
import {
  createOtpSendGate,
  formatOtpCountdown,
  hasOwnCountryCode,
  isValidContactPhone,
  isValidOTP,
  normalizeContactPhone,
  otpCountdownLeft,
  otpResendSeconds,
  startOtpCountdown,
  tickOtpCountdown,
  triggerHaptic,
  withoutCubanCode,
  formatPhoneForDisplay,
} from '@tricigo/utils';
import { DEMO_MODE, DEMO_DIAL_CODES, isValidDemoPhone, normalizeDemoPhone } from '@/config/demo';
import { colors, darkColors } from '@tricigo/theme';
import { useAuthStore } from '@/stores/auth.store';
import { useThemeStore } from '@/stores/theme.store';
import { useTokens } from '@/hooks/useTokens';
import { SwitchAccountFooter } from '@/components/auth/SwitchAccountFooter';
import { otpWaitText } from '@/lib/otpWaitText';

type Step = 'phone' | 'otp';

export default function VerifyPhoneScreen() {
  const { t } = useTranslation('common');
  const resolvedScheme = useThemeStore((s) => s.resolvedScheme);
  const isDark = resolvedScheme === 'dark';
  const tokens = useTokens();
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);

  const [step, setStep] = useState<Step>('phone');
  const [phone, setPhone] = useState('');
  // Optional, and pre-filled with whatever the provider already gave us.
  // Sign in with Apple returns the name only on the FIRST authorization, so
  // it is captured at sign-in (auth.service.signInWithAppleIdToken) and shown
  // here for confirmation — never demanded again. Asking for a name Apple had
  // already supplied is what App Review rejected under Guideline 4.
  const [fullName, setFullName] = useState(user?.full_name ?? '');
  const [nameTouched, setNameTouched] = useState(false);
  const [dialCode, setDialCode] = useState<string>(DEMO_MODE ? DEMO_DIAL_CODES[0]!.code : '+53');
  const [dialPickerOpen, setDialPickerOpen] = useState(false);
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  // The send and resend buttons count down to a deadline, not by ticks (as on verify-otp): JS
  // timers stop while the app is in the background, and after a 429 the wait can be hours, so a
  // counter that lost one second per tick came back still holding the send (Codex review of
  // #1441, R3). A phone clock set back does not make it grow.
  const [countdown, setCountdown] = useState(() => startOtpCountdown(0, Date.now()));
  const resendTimer = otpCountdownLeft(countdown);
  const counting = resendTimer > 0;
  const holdResend = (sec: number) => setCountdown(startOtpCountdown(sec, Date.now()));
  const [normalizedPhone, setNormalizedPhone] = useState('');
  // After a 429 the number gets no new code for a while, but one from an earlier
  // send can still be valid: offer the code step, as the login does.
  const [offerCode, setOfferCode] = useState(false);
  // Ties each answer of the code send to the number on screen. The field stays editable while a
  // send is out: a late answer for the old number must not show its message, its offer or its
  // wait for the new one (same gate as the login).
  const [otpGate] = useState(createOtpSendGate);
  // True after a 429 for the number on screen: "Enviar código" stays off until the server's
  // wait ends, as "Reenviar código" does on the code step, and as in the login. Editing the
  // number or its dial code turns it back on.
  const [sendBlocked, setSendBlocked] = useState(false);
  const sendHeld = sendBlocked && counting;
  // The number or its dial code changed: answers still out belong to the old number, and its
  // block does not hold the new one.
  const numberChanged = () => {
    otpGate.edit();
    setSendBlocked(false);
  };

  const changePhone = (v: string) => {
    setPhone(DEMO_MODE ? v : withoutCubanCode(v));
    setOfferCode(false);
    if (error) setError('');
    numberChanged();
  };

  // The name captured from the Apple credential is written right after the
  // token exchange, which can land after this screen has mounted. Adopt it
  // when it arrives — unless the user already started typing their own.
  useEffect(() => {
    if (!nameTouched && user?.full_name) setFullName(user.full_name);
  }, [user?.full_name, nameTouched]);

  // One tick a second while it runs; each tick reads the clock, so the first one after the app
  // comes back to the foreground already shows what is left.
  useEffect(() => {
    if (!counting) return;
    const interval = setInterval(() => setCountdown((c) => tickOtpCountdown(c, Date.now())), 1000);
    return () => clearInterval(interval);
  }, [counting]);

  const handleSendCode = async () => {
    if (sendHeld) return;
    setError('');
    const isValid = DEMO_MODE ? isValidDemoPhone(phone) : isValidContactPhone(phone);
    if (!isValid) {
      setError(t(DEMO_MODE ? 'auth.invalid_phone' : 'errors.contact_phone_invalid'));
      return;
    }

    const normalized = DEMO_MODE
      ? normalizeDemoPhone(phone, dialCode)
      : normalizeContactPhone(phone);
    setNormalizedPhone(normalized);
    const ticket = otpGate.send();
    setLoading(true);
    try {
      // Link phone to the current OAuth account (sends OTP)
      await authService.linkPhone(normalized);
      // The number was edited while this send was out: stay on the number for the new one.
      if (!otpGate.current(ticket)) return;
      setStep('otp');
      setSendBlocked(false);
      holdResend(60);
    } catch (err) {
      if (!otpGate.current(ticket)) return;
      if (isRateLimitError(err)) {
        holdResend(otpResendSeconds(err.retryAfterSec));
        setSendBlocked(true);
        setOfferCode(true);
        setError(otpWaitText(t, err));
      } else {
        setError(isSmsPausedError(err) ? t('auth.sms_paused') : t('errors.generic'));
      }
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOTP = async () => {
    setError('');
    if (!isValidOTP(code)) {
      setError(t('auth.invalid_otp'));
      return;
    }

    setLoading(true);
    try {
      await authService.verifyPhoneLink(normalizedPhone, code);
      // Update user profile with the phone (and the name, if the user typed
      // or confirmed one — it is optional, so an empty field just means the
      // profile keeps whatever it already had).
      if (user) {
        const typedName = fullName.trim();
        const updated = await authService.updateProfile(user.id, {
          phone: normalizedPhone,
          ...(typedName && typedName !== user.full_name ? { full_name: typedName } : {}),
        });
        setUser(updated);
      }
      // Navigation handled by auth guard in _layout.tsx
    } catch (err) {
      // Surface the EF's stable error code (set by verifyPhoneLink) instead of
      // a generic message: PHONE_TAKEN / INVALID_CODE reuse existing translated
      // copy so the user knows whether to pick another number or retype.
      const code = (err as { code?: string } | null)?.code;
      setError(
        code === 'PHONE_TAKEN'
          ? t('auth.phone_taken_existing_account')
          : code === 'INVALID_CODE'
            ? t('auth.invalid_otp')
            : t('errors.generic'),
      );
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async () => {
    const ticket = otpGate.send();
    try {
      await authService.linkPhone(normalizedPhone);
      // "Cambiar número" was tapped while this resend was out: it belongs to the old number.
      if (!otpGate.current(ticket)) return;
      setSendBlocked(false);
      holdResend(60);
      // UX: mirrors verify-otp + driver R5 — silent resend makes the
      // user wonder if the send actually fired.
      triggerHaptic('light');
      Toast.show({
        type: 'success',
        text1: t('auth.resend_success_title', { defaultValue: 'Código reenviado' }),
        text2: t('auth.resend_success_body', { defaultValue: 'Revisa los mensajes del teléfono.' }),
        visibilityTime: 2500,
      });
    } catch (err) {
      if (!otpGate.current(ticket)) return;
      if (isRateLimitError(err)) {
        holdResend(otpResendSeconds(err.retryAfterSec));
        setSendBlocked(true);
        setError(otpWaitText(t, err));
      } else {
        setError(isSmsPausedError(err) ? t('auth.sms_paused_resend') : t('errors.generic'));
      }
    }
  };

  return (
    <Screen bg="white" padded={false}>
      <LinearGradient
        colors={['#FF4D00', '#FF6B2C']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={{ height: 4 }}
      />

      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        className="flex-1"
      >
        <View className="flex-1 justify-center px-6">
          {/* Icon */}
          <View
            className="w-20 h-20 rounded-full items-center justify-center mb-6"
            style={{ backgroundColor: isDark ? 'rgba(255, 77, 0, 0.15)' : 'rgba(255, 77, 0, 0.08)' }}
          >
            <Ionicons
              name={step === 'phone' ? 'call-outline' : 'shield-checkmark-outline'}
              size={40}
              color={colors.brand.orange}
            />
          </View>

          {step === 'phone' ? (
            <>
              <Text variant="h3" className="mb-2">
                {t('auth.verify_phone_title', { defaultValue: 'Verifica tu teléfono' })}
              </Text>
              <Text variant="body" color="secondary" className="mb-8">
                {t('auth.verify_phone_subtitle', {
                  defaultValue: 'Necesitamos tu número para contactarte durante el viaje y para emergencias',
                })}
              </Text>

              <View className="flex-row items-center gap-2 mb-1">
                {DEMO_MODE ? (
                  <Pressable
                    onPress={() => setDialPickerOpen(true)}
                    className="bg-neutral-100 dark:bg-neutral-800 rounded-xl px-3 py-3.5 flex-row items-center gap-1"
                    accessibilityRole="button"
                  >
                    <Text variant="body" className="font-semibold">
                      {DEMO_DIAL_CODES.find((d) => d.code === dialCode)?.emoji ?? '🏳️'} {dialCode}
                    </Text>
                  </Pressable>
                ) : hasOwnCountryCode(phone) ? null : (
                  <View className="bg-neutral-100 dark:bg-neutral-800 rounded-xl px-3 py-3.5 flex-row items-center">
                    <Text variant="body" className="font-semibold">🇨🇺 +53</Text>
                  </View>
                )}
                <View className="flex-1">
                  <Input
                    placeholder={
                      DEMO_MODE
                        ? '999999999'
                        : t('rider:auth.phone_placeholder_local', { defaultValue: '5XXXXXXX o 6XXXXXXX' })
                    }
                    keyboardType="phone-pad"
                    value={phone}
                    onChangeText={changePhone}
                    accessibilityLabel={t('auth.phone_input_label')}
                    autoFocus
                  />
                </View>
              </View>
              {DEMO_MODE ? null : <PhoneCountrySwitch phone={phone} onSwitch={changePhone} />}

              {/* Dial-code picker (demo mode only) */}
              {DEMO_MODE && dialPickerOpen && (
                <Modal transparent animationType="fade" onRequestClose={() => setDialPickerOpen(false)}>
                  <Pressable
                    style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'center', paddingHorizontal: 24 }}
                    onPress={() => setDialPickerOpen(false)}
                  >
                    <View style={{ backgroundColor: tokens.bg.elev1, borderRadius: 16, padding: 12 }}>
                      {DEMO_DIAL_CODES.map((d) => (
                        <Pressable
                          key={d.code}
                          onPress={() => { setDialCode(d.code); setDialPickerOpen(false); numberChanged(); }}
                          style={({ pressed }) => ({
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 10,
                            padding: 14,
                            borderRadius: 12,
                            backgroundColor: pressed ? tokens.bg.elev2 : 'transparent',
                          })}
                        >
                          <Text variant="body" className="font-semibold">{d.emoji} {d.code}</Text>
                          <Text variant="body" color="secondary">{d.label}</Text>
                        </Pressable>
                      ))}
                    </View>
                  </Pressable>
                </Modal>
              )}

              {/* Optional name. Sits BELOW the phone on purpose: the phone is
                  the required field, this one only confirms what the provider
                  already told us. It is deliberately absent from the button's
                  `disabled` rule — nothing here may block the user. */}
              <View className="mt-5">
                <Input
                  label={t('auth.name_optional_label', { defaultValue: 'Nombre (opcional)' })}
                  placeholder={t('profile.name_placeholder', { defaultValue: 'Tu nombre completo' })}
                  value={fullName}
                  onChangeText={(v) => {
                    setNameTouched(true);
                    setFullName(v);
                  }}
                  leftIcon={<Ionicons name="person-outline" size={20} color={isDark ? darkColors.text.secondary : colors.neutral[400]} />}
                  autoCapitalize="words"
                  maxLength={80}
                />
                <Text variant="caption" color="tertiary" className="mt-1 ml-1">
                  {t('auth.name_optional_help', {
                    defaultValue: 'Para que los conductores sepan quién eres',
                  })}
                </Text>
              </View>

              {error ? (
                <Text variant="bodySmall" color="error" className="mb-2 mt-3">{error}</Text>
              ) : null}

              {/* Off while a 429 for this same number holds it, with what is left of the wait. */}
              <Button
                title={sendHeld ? `${t('auth.send_code')} (${formatOtpCountdown(resendTimer)})` : t('auth.send_code')}
                onPress={handleSendCode}
                loading={loading}
                disabled={phone.length < 7 || loading || sendHeld}
                fullWidth
                size="lg"
                className="mt-2"
              />

              {offerCode ? (
                <Button
                  title={t('auth.have_code_enter_it')}
                  variant="ghost"
                  onPress={() => { setStep('otp'); setError(''); }}
                  disabled={loading}
                  fullWidth
                  className="mt-2"
                />
              ) : null}
            </>
          ) : (
            <>
              <Text variant="h3" className="mb-2">
                {t('auth.otp_title')}
              </Text>
              <Text variant="body" color="secondary" className="mb-2">
                {t('auth.otp_subtitle', { phone: formatPhoneForDisplay(normalizedPhone) })}
              </Text>

              <View className="bg-neutral-50 dark:bg-neutral-900 rounded-xl px-4 py-2.5 flex-row items-center mb-8 self-start">
                <Ionicons name="call-outline" size={16} color={colors.brand.orange} />
                <Text variant="body" className="ml-2 font-semibold">{formatPhoneForDisplay(normalizedPhone)}</Text>
              </View>

              <Input
                label={t('auth.otp_placeholder')}
                placeholder="000000"
                keyboardType="number-pad"
                maxLength={6}
                value={code}
                onChangeText={(v) => {
                  // UX: clear stale error as the user retypes — same pattern
                  // we use everywhere else in the auth flow.
                  if (error) setError('');
                  setCode(v);
                }}
                leftIcon={<Ionicons name="keypad-outline" size={20} color={isDark ? darkColors.text.secondary : colors.neutral[400]} />}
                autoFocus
              />

              {error ? (
                <Text variant="bodySmall" color="error" className="mb-2">{error}</Text>
              ) : null}

              <Button
                title={t('auth.verify')}
                onPress={handleVerifyOTP}
                loading={loading}
                disabled={code.length !== 6 || loading}
                fullWidth
                size="lg"
              />

              <Button
                title={resendTimer > 0 ? `${t('auth.resend_code')} (${formatOtpCountdown(resendTimer)})` : t('auth.resend_code')}
                variant="ghost"
                onPress={handleResend}
                disabled={resendTimer > 0}
                className="mt-4"
                fullWidth
              />

              {/* Back to phone input */}
              <Button
                title={t('auth.change_phone', { defaultValue: 'Cambiar número' })}
                variant="ghost"
                onPress={() => { setStep('phone'); setCode(''); setError(''); otpGate.edit(); }}
                className="mt-2"
                fullWidth
              />
            </>
          )}

          {/* Escape hatch (Apple Guideline 2.1 / HIG escape-routes): a user who
              signed in with Google/Apple lands here with no phone, can't skip,
              and the RootNavigator guard bounces them back if they try to leave.
              Without this, whoever can't get a code is trapped.
              Reuses the same logout footer as complete-profile. */}
          <SwitchAccountFooter />
        </View>
      </KeyboardAvoidingView>
    </Screen>
  );
}
