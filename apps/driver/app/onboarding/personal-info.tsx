import React, { useState, useMemo, useEffect, useRef } from 'react';
import { View, Pressable, ScrollView, Modal } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import Toast from 'react-native-toast-message';
import { Screen } from '@tricigo/ui/Screen';
import { KeyboardAwareView } from '@tricigo/ui/KeyboardAwareView';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@tricigo/ui/Text';
import { Input } from '@tricigo/ui/Input';
import { Button } from '@tricigo/ui/Button';
import { Card } from '@tricigo/ui/Card';
import { StatusStepper } from '@tricigo/ui/StatusStepper';
import { AnimatedCard } from '@tricigo/ui/AnimatedCard';
import { useTranslation } from '@tricigo/i18n';
import { colors, midnightEmber } from '@tricigo/theme';
import { authService, isRateLimitError, isSmsPausedError, referralService } from '@tricigo/api';
import type { InviteCodeResult } from '@tricigo/api';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useAuthStore } from '@/stores/auth.store';
import { useOnboardingStore } from '@/stores/onboarding.store';
import { SwitchAccountFooter } from '@/components/onboarding/SwitchAccountFooter';
import { inviteCodeErrorMessage } from '@/utils/inviteCode';
import { isValidEmail, sanitizeText, isValidCubanId, isValidCubanPhone, normalizeCubanPhone, isValidOTP, CUBA_PROVINCES, CUBA_MUNICIPALITIES, realEmail, formatPhoneForDisplay } from '@tricigo/utils';
import { useResponsive } from '@tricigo/ui/hooks/useResponsive';
import { useAndroidKeyboardRoom } from '@tricigo/ui/useAndroidKeyboardRoom';
import { useFirstErrorReveal } from '@/hooks/useFirstErrorReveal';
import { Switch } from '@tricigo/ui/Switch';

/** The form fields top to bottom, for TG-72's "go to the first error". */
const FIELD_ORDER = ['fullName', 'phone', 'email', 'identityNumber', 'province', 'municipality', 'address'] as const;

/**
 * "Aplicar código" comes up under the invitation code with its first letter: 77 points with the
 * usual letter. The keyboard is already open by then, and it stayed under it (TG-479).
 */
const UNDER_THE_CODE = 90;

function useSteps() {
  const { t } = useTranslation('driver');
  return [
    { key: 'personal', label: t('onboarding.step_personal_short', { defaultValue: 'Tus datos' }) },
    { key: 'vehicle', label: t('onboarding.step_vehicle', { defaultValue: 'Vehículo' }) },
    { key: 'documents', label: t('onboarding.step_docs', { defaultValue: 'Docs' }) },
    { key: 'review', label: t('onboarding.step_review', { defaultValue: 'Revisión' }) },
  ];
}

/** Styled select dropdown using Pressable cards */
function SelectField({
  label,
  value,
  options,
  onSelect,
  placeholder,
  error,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onSelect: (value: string) => void;
  placeholder: string;
  error?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const selectedLabel = options.find((o) => o.value === value)?.label;

  return (
    <View className="mb-4">
      <Text variant="bodySmall" color="inverse" className="mb-1.5 font-medium opacity-70">
        {label}
      </Text>
      <Pressable
        onPress={() => setExpanded(!expanded)}
        className="flex-row items-center justify-between border rounded-xl px-4 py-3.5"
        style={{
          backgroundColor: midnightEmber.map.bg.surface,
          borderColor: error ? midnightEmber.state.danger : midnightEmber.map.line.hairline,
        }}
      >
        <Text
          variant="body"
          style={{ color: selectedLabel ? midnightEmber.map.text.primary : midnightEmber.map.text.tertiary }}
        >
          {selectedLabel || placeholder}
        </Text>
        <Ionicons
          name={expanded ? 'chevron-up' : 'chevron-down'}
          size={18}
          color={midnightEmber.map.text.tertiary}
        />
      </Pressable>
      {error && (
        <Text variant="caption" color="error" style={{ color: colors.error.onDark }} className="mt-1">
          {error}
        </Text>
      )}
      {expanded && (
        <View
          className="border rounded-xl mt-1 max-h-48 overflow-hidden"
          style={{
            backgroundColor: midnightEmber.map.bg.surface,
            borderColor: midnightEmber.map.line.hairline,
          }}
        >
          <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled" style={{ maxHeight: 192 }}>
            {options.map((opt) => (
              <Pressable
                key={opt.value}
                onPress={() => {
                  onSelect(opt.value);
                  setExpanded(false);
                }}
                className="px-4 py-3 border-b"
                style={{
                  borderBottomColor: midnightEmber.map.line.hairline,
                  backgroundColor: opt.value === value ? midnightEmber.accent.glow : undefined,
                }}
              >
                <View className="flex-row items-center">
                  {opt.value === value && (
                    <Ionicons name="checkmark-circle" size={16} color={midnightEmber.accent[500]} style={{ marginRight: 8 }} />
                  )}
                  <Text
                    variant="bodySmall"
                    style={{ color: opt.value === value ? midnightEmber.accent[500] : midnightEmber.map.text.primary }}
                  >
                    {opt.label}
                  </Text>
                </View>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      )}
    </View>
  );
}

export default function PersonalInfoScreen() {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation('driver');
  const { t: tc } = useTranslation('common');
  const STEPS = useSteps();
  const { isPhone } = useResponsive();
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);
  const { personalInfo, setPersonalInfo } = useOnboardingStore();

  // TG-72: the account's phone is the one it confirmed by SMS (OTP login, or
  // linked earlier in this onboarding; since 00599 a client can only write the
  // number its account confirmed). It is shown as fixed data: changing it is a
  // separate, explicit action that sends a new code. Before, the field stayed
  // editable behind a fixed "+53", and a confirmed number from outside Cuba was
  // flagged as an invalid Cuban number, blocking the step.
  const confirmedPhone = user?.phone || '';
  const [changingPhone, setChangingPhone] = useState(false);
  const phoneLocked = !!confirmedPhone && !changingPhone;

  // Form state
  const [fullName, setFullName] = useState(personalInfo.full_name || user?.full_name || '');
  const [phone, setPhone] = useState(
    confirmedPhone ? '' : (personalInfo.phone || '').replace(/^\+53/, ''),
  );
  // BUG-205 (3b): pre-fill email lazily. The user object can hydrate after the
  // first render (e.g. after Supabase Auth resolves a Google OAuth session),
  // so a one-shot useState initializer leaves the field blank. We use a ref to
  // remember whether the user typed manually so we don't clobber their input
  // when `user.email` arrives later.
  const [email, setEmailState] = useState(personalInfo.email || realEmail(user?.email) || '');
  const userEditedEmailRef = useRef(!!personalInfo.email);
  const setEmail = (val: string) => {
    userEditedEmailRef.current = true;
    setEmailState(val);
  };
  useEffect(() => {
    // Skip the synthetic phone-OTP placeholder — only pre-fill a real address.
    const real = realEmail(user?.email);
    if (!userEditedEmailRef.current && !email && real) {
      setEmailState(real);
    }
  }, [user?.email, email]);
  const [identityNumber, setIdentityNumber] = useState(personalInfo.identity_number || '');
  const [province, setProvince] = useState(personalInfo.province || '');
  const [municipality, setMunicipality] = useState(personalInfo.municipality || '');
  const [address, setAddress] = useState(personalInfo.address || '');
  const [hasCriminalRecord, setHasCriminalRecord] = useState(personalInfo.has_criminal_record || false);
  const [criminalDetails, setCriminalDetails] = useState(personalInfo.criminal_record_details || '');

  // Optional "Código de invitación" (00619): either an acquisition code
  // (influencer, QR bag, driver group), which only records how the driver
  // found us, or a friend's referral code. A referral pays its bonus on the
  // driver's first completed ride (00615), and a code applied after the driver
  // has already completed rides never pays, so onboarding is where to ask.
  // Leaving the field empty never blocks the step.
  const [inviteCode, setInviteCode] = useState('');
  const [inviteApplied, setInviteApplied] = useState<InviteCodeResult['kind'] | null>(null);
  const [inviteApplying, setInviteApplying] = useState(false);

  const inviteSourceAppliedText = tc('profile.invite_code_source_applied', {
    defaultValue: '¡Gracias! Ya sabemos cómo nos conociste.',
  });

  useEffect(() => {
    if (!user?.id) return;
    let cancelled = false;
    (async () => {
      try {
        const referred = await referralService.hasBeenReferred(user.id);
        if (referred) {
          if (!cancelled) setInviteApplied('referral');
          return;
        }
        // Deferred deep link: tricigo-driver://refer/<code> stashed by
        // app/refer/[code].tsx before the driver logged in.
        const pending = await AsyncStorage.getItem('pending_referral_code');
        if (!pending || cancelled) return;
        await AsyncStorage.removeItem('pending_referral_code');
        try {
          const result = await referralService.applyInviteCode(user.id, pending);
          if (!cancelled) {
            setInviteApplied(result.kind);
            Toast.show({
              type: 'success',
              text1: result.kind === 'source'
                ? inviteSourceAppliedText
                : t('onboarding.referral_applied_title', { defaultValue: 'Código de referido aplicado' }),
            });
          }
        } catch {
          // Invalid/duplicate stash — surface it in the field so they can fix it.
          if (!cancelled) setInviteCode(pending.toUpperCase());
        }
      } catch {
        /* best-effort — the field still works manually */
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const handleApplyInviteCode = async () => {
    if (!user?.id || !inviteCode.trim() || inviteApplying) return;
    setInviteApplying(true);
    try {
      const result = await referralService.applyInviteCode(user.id, inviteCode.trim());
      setInviteApplied(result.kind);
      Toast.show(
        result.kind === 'source'
          ? { type: 'success', text1: inviteSourceAppliedText }
          : {
              type: 'success',
              text1: t('onboarding.referral_applied_title', { defaultValue: 'Código de referido aplicado' }),
              text2: t('onboarding.referral_applied_body', { defaultValue: 'El bono se acreditará cuando completes tu primer viaje.' }),
            },
      );
    } catch (err) {
      Toast.show({
        type: 'error',
        text1: tc('error', { defaultValue: 'Ha ocurrido un error' }),
        text2: inviteCodeErrorMessage(
          err,
          tc('profile.invite_code_invalid', { defaultValue: 'Ese código no existe. Revísalo o deja el campo vacío.' }),
        ),
      });
    } finally {
      setInviteApplying(false);
    }
  };

  // Errors
  const [errors, setErrors] = useState<Record<string, string>>({});
  const { scrollRef, contentRef, fieldRef, inputRef, revealFirstError } = useFirstErrorReveal(FIELD_ORDER);
  const { keyboardRoom, revealField } = useAndroidKeyboardRoom(scrollRef, contentRef, { gap: UNDER_THE_CODE });

  // Phone OTP verification (OAuth signups type the phone by hand — it must be
  // verified before the application accepts it; OTP logins already verified it).
  const [otpVisible, setOtpVisible] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [otpError, setOtpError] = useState('');
  const [otpLoading, setOtpLoading] = useState(false);
  const [sendingCode, setSendingCode] = useState(false);
  const [resendTimer, setResendTimer] = useState(0);
  const [pendingPhone, setPendingPhone] = useState('');

  useEffect(() => {
    if (resendTimer <= 0) return;
    const interval = setInterval(() => {
      setResendTimer((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resendTimer > 0]);

  // Dynamic municipalities based on selected province
  const municipalities = useMemo(() => {
    if (!province) return [];
    return CUBA_MUNICIPALITIES[province] || [];
  }, [province]);

  // Reset municipality when province changes
  const handleProvinceChange = (value: string) => {
    setProvince(value);
    setMunicipality('');
  };

  const validate = (): Record<string, string> => {
    const newErrors: Record<string, string> = {};
    const trimmedName = sanitizeText(fullName);

    if (!trimmedName || trimmedName.length < 2) {
      newErrors.fullName = t('onboarding.error_name_required');
    }
    const normalizedPhone = phone.trim().startsWith('+53') ? phone.trim() : `+53${phone.trim()}`;
    if (phoneLocked) {
      // Confirmed by SMS: nothing to check.
    } else if (!phone.trim()) {
      newErrors.phone = t('onboarding.error_phone_required', { defaultValue: 'El teléfono es obligatorio' });
    } else if (!isValidCubanPhone(normalizedPhone)) {
      newErrors.phone = t('onboarding.error_phone_invalid', { defaultValue: 'Número cubano inválido (5XXXXXXX o 6XXXXXXX)' });
    }
    if (email.trim() && !isValidEmail(email.trim())) {
      newErrors.email = t('onboarding.error_invalid_email');
    }
    if (!identityNumber.trim()) {
      newErrors.identityNumber = t('onboarding.error_identity_required');
    } else if (!isValidCubanId(identityNumber.trim())) {
      newErrors.identityNumber = t('onboarding.error_identity_invalid');
    }
    if (!province) {
      newErrors.province = t('onboarding.error_province_required');
    }
    if (!municipality) {
      newErrors.municipality = t('onboarding.error_municipality_required');
    }
    if (!address.trim()) {
      newErrors.address = t('onboarding.error_address_required');
    }

    setErrors(newErrors);
    return newErrors;
  };

  const proceedToVehicle = (normalizedPhone: string) => {
    setPersonalInfo({
      full_name: sanitizeText(fullName),
      phone: normalizedPhone,
      email: email.trim(),
      identity_number: identityNumber.trim(),
      province,
      municipality,
      address: address.trim(),
      has_criminal_record: hasCriminalRecord,
      criminal_record_details: hasCriminalRecord ? criminalDetails.trim() : '',
    });
    router.push('/onboarding/vehicle-info');
  };

  const handleNext = async () => {
    const found = validate();
    if (Object.keys(found).length > 0) {
      // TG-72: take the driver to the first field with an error and focus it;
      // on a tall form the error was often above the fold.
      revealFirstError(found);
      // UX: without a global cue, drivers hit "Siguiente" and the button
      // appears to do nothing — the inline red marks are easy to miss on
      // a tall form. This toast tells them WHY it didn't advance.
      Toast.show({
        type: 'error',
        text1: t('onboarding.validation_summary_title', { defaultValue: 'Revisa los campos' }),
        text2: t('onboarding.validation_summary_sub', { defaultValue: 'Faltan datos o hay errores marcados en rojo.' }),
        visibilityTime: 3000,
      });
      return;
    }
    if (phoneLocked) {
      proceedToVehicle(confirmedPhone);
      return;
    }
    const finalPhone = phone.trim().startsWith('+53') ? phone.trim() : `+53${phone.trim()}`;
    const normalizedPhone = normalizeCubanPhone(finalPhone);

    // Phone already verified for this account (OTP login, or linked earlier in
    // this onboarding) → no OTP round-trip needed.
    if (user?.phone === normalizedPhone) {
      proceedToVehicle(normalizedPhone);
      return;
    }

    // OAuth signup: the phone was typed by hand. Verify it via OTP (same D7
    // chain as login) before the application accepts it — otherwise drivers
    // could submit someone else's / a wrong number (SMS, passenger contact and
    // SOS all depend on it).
    setSendingCode(true);
    try {
      await authService.linkPhone(normalizedPhone);
      setPendingPhone(normalizedPhone);
      setOtpCode('');
      setOtpError('');
      setResendTimer(60);
      setOtpVisible(true);
    } catch (err) {
      Toast.show({
        type: 'error',
        text1: isRateLimitError(err)
          ? tc('auth.otp_rate_limited_body')
          : isSmsPausedError(err) ? tc('auth.sms_paused') : tc('auth.send_otp_failed'),
        visibilityTime: 3000,
      });
    } finally {
      setSendingCode(false);
    }
  };

  const handleVerifyOtp = async () => {
    setOtpError('');
    if (!isValidOTP(otpCode)) {
      setOtpError(tc('auth.invalid_otp'));
      return;
    }
    setOtpLoading(true);
    try {
      // link-phone EF validates the code and links the phone server-side
      // (auth.users + public.users mirror) — no separate updateProfile needed.
      await authService.verifyPhoneLink(pendingPhone, otpCode);
      // The new number is the confirmed one from here on, whatever the refresh
      // below does: with the old one in the store, opening this step again put
      // it back in the application (TG-72).
      const linkedUser = useAuthStore.getState().user;
      if (linkedUser) {
        setUser({ ...linkedUser, phone: pendingPhone });
        try {
          const updated = await authService.getUserById(linkedUser.id);
          if (updated) setUser({ ...updated, phone: pendingPhone });
        } catch { /* store refresh is best-effort — the server already linked it */ }
      }
      setChangingPhone(false);
      setOtpVisible(false);
      proceedToVehicle(pendingPhone);
    } catch (err) {
      const code = (err as Error & { code?: string }).code;
      setOtpError(
        code === 'PHONE_TAKEN'
          ? tc('auth.phone_taken')
          : code === 'INVALID_CODE'
            ? tc('auth.invalid_otp')
            : tc('errors.generic'),
      );
    } finally {
      setOtpLoading(false);
    }
  };

  const handleResendOtp = async () => {
    try {
      await authService.linkPhone(pendingPhone);
      setResendTimer(60);
      Toast.show({
        type: 'success',
        text1: tc('auth.resend_success_title', { defaultValue: 'Código reenviado' }),
        text2: tc('auth.resend_success_body', { defaultValue: 'Revisa los mensajes del teléfono.' }),
        visibilityTime: 2500,
      });
    } catch (err) {
      setOtpError(
        isRateLimitError(err)
          ? tc('auth.otp_rate_limited_body')
          : isSmsPausedError(err) ? tc('auth.sms_paused_resend') : tc('auth.send_otp_failed'),
      );
    }
  };

  return (
    <Screen edges={['left', 'right']} bg="dark" statusBarStyle="light-content" padded={false}>
      {/* The ScrollView below handles the keyboard: on iOS by itself, in window coordinates, and on
          Android with useAndroidKeyboardRoom. KeyboardAvoidingView measures from its parent and misses
          the stack header, and with edge to edge it left fields under the keyboard (TG-479). */}
      <View className="flex-1">
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={{ flexGrow: 1, paddingBottom: 40 + insets.bottom + keyboardRoom }}
          automaticallyAdjustKeyboardInsets
          onFocus={revealField}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View ref={contentRef} collapsable={false}>
          {/* Header gradient */}
          <LinearGradient
            colors={[midnightEmber.map.bg.surface, midnightEmber.map.bg.canvas]}
            style={{ paddingTop: 12, paddingBottom: 20, paddingHorizontal: 20 }}
          >
            <View style={!isPhone ? { maxWidth: 480, width: '100%', alignSelf: 'center' } : undefined}>
              <StatusStepper steps={STEPS} currentStep="personal" variant="dark" className="mb-4" />
            </View>
          </LinearGradient>

          {/* Orange accent line */}
          <LinearGradient
            colors={[midnightEmber.accent[500], midnightEmber.accent[400]]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={{ height: 3 }}
          />

          <View
            className="px-5 pt-6"
            style={!isPhone ? { maxWidth: 480, width: '100%', alignSelf: 'center' } : undefined}
          >
            {/* ─── Section 1: Personal Data ─── */}
            <AnimatedCard delay={0} duration={400}>
              <View className="flex-row items-center mb-4">
                <View
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 9999,
                    alignItems: 'center',
                    justifyContent: 'center',
                    marginRight: 12,
                    backgroundColor: midnightEmber.accent[100],
                  }}
                >
                  <Ionicons name="person" size={20} color={midnightEmber.accent[500]} />
                </View>
                <View>
                  <Text variant="h3" color="inverse">
                    {t('onboarding.section_personal')}
                  </Text>
                  <Text variant="caption" color="secondary" style={{ color: midnightEmber.map.text.secondary }}>
                    {t('onboarding.step_n_of_total', { step: 1, total: 4 })}
                  </Text>
                </View>
              </View>
            </AnimatedCard>

            <AnimatedCard delay={100} duration={400}>
              <Card
                forceDark
                variant="filled"
                padding="lg"
                className="mb-5"
                style={{ backgroundColor: midnightEmber.map.bg.surface }}
              >
                <View ref={fieldRef('fullName')} collapsable={false}>
                  <Input
                    ref={inputRef('fullName')}
                    label={t('onboarding.full_name')}
                    placeholder="Juan Pérez"
                    value={fullName}
                    onChangeText={setFullName}
                    error={errors.fullName}
                    variant="dark"
                    autoFocus
                  />
                </View>
                <View ref={fieldRef('phone')} collapsable={false}>
                  <Text variant="bodySmall" color="inverse" className="mb-1.5 font-medium opacity-70">
                    {t('onboarding.phone')}
                  </Text>
                  {phoneLocked ? (
                    <View
                      className="flex-row items-center justify-between border rounded-xl px-4 py-3.5 mb-4"
                      style={{
                        backgroundColor: midnightEmber.map.bg.sunken,
                        borderColor: midnightEmber.map.line.hairline,
                      }}
                    >
                      <View className="flex-1 mr-3">
                        <Text variant="body" color="inverse" className="font-semibold" testID="confirmed-phone">
                          {formatPhoneForDisplay(confirmedPhone)}
                        </Text>
                        <View className="flex-row items-center mt-1">
                          <Ionicons name="checkmark-circle" size={14} color={midnightEmber.state.success} />
                          <Text variant="caption" className="ml-1" style={{ color: midnightEmber.map.text.secondary }}>
                            {t('onboarding.phone_verified')}
                          </Text>
                        </View>
                      </View>
                      <Pressable
                        onPress={() => {
                          setPhone('');
                          setErrors((prev) => ({ ...prev, phone: '' }));
                          setChangingPhone(true);
                        }}
                        accessibilityRole="button"
                        accessibilityLabel={t('onboarding.change_phone')}
                        hitSlop={8}
                      >
                        <Text variant="bodySmall" className="font-semibold" style={{ color: midnightEmber.accent[500] }}>
                          {t('onboarding.change_phone')}
                        </Text>
                      </Pressable>
                    </View>
                  ) : (
                    <>
                      <Input
                        ref={inputRef('phone')}
                        placeholder={t('common.phone_placeholder', { defaultValue: '5XXXXXXX o 6XXXXXXX' })}
                        accessibilityLabel={t('onboarding.phone')}
                        keyboardType="phone-pad"
                        phoneCountryCode="+53"
                        maxLength={8}
                        value={phone}
                        onChangeText={setPhone}
                        error={errors.phone}
                        variant="dark"
                        autoFocus={changingPhone}
                      />
                      {changingPhone && (
                        <View className="flex-row items-center justify-between -mt-2 mb-4">
                          <Text variant="caption" className="flex-1 mr-3" style={{ color: midnightEmber.map.text.secondary }}>
                            {t('onboarding.change_phone_hint')}
                          </Text>
                          <Pressable
                            onPress={() => {
                              setPhone('');
                              setErrors((prev) => ({ ...prev, phone: '' }));
                              setChangingPhone(false);
                            }}
                            accessibilityRole="button"
                            accessibilityLabel={t('onboarding.keep_phone')}
                            hitSlop={8}
                          >
                            <Text variant="bodySmall" className="font-semibold" style={{ color: midnightEmber.accent[500] }}>
                              {t('onboarding.keep_phone')}
                            </Text>
                          </Pressable>
                        </View>
                      )}
                    </>
                  )}
                </View>
                <View ref={fieldRef('email')} collapsable={false}>
                <Input
                  ref={inputRef('email')}
                  // BUG-205 (3a): the i18n value for `onboarding.email` already
                  // includes "(opcional)" / "(optional)" / "(opcional)" in
                  // every locale. Concatenating an extra
                  // t('common.optional_suffix') produced "Correo (opcional) (opcional)".
                  label={t('onboarding.email')}
                  placeholder={t('onboarding.email_placeholder', { defaultValue: 'email@ejemplo.com' })}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  value={email}
                  onChangeText={setEmail}
                  error={errors.email}
                  variant="dark"
                />
                </View>
                <View ref={fieldRef('identityNumber')} collapsable={false}>
                <Input
                  ref={inputRef('identityNumber')}
                  label={t('onboarding.identity_number')}
                  placeholder={t('onboarding.identity_number_placeholder')}
                  keyboardType="number-pad"
                  maxLength={11}
                  value={identityNumber}
                  onChangeText={setIdentityNumber}
                  error={errors.identityNumber}
                  variant="dark"
                />
                </View>
              </Card>
            </AnimatedCard>

            {/* ─── Section 2: Location ─── */}
            <AnimatedCard delay={200} duration={400}>
              <View className="flex-row items-center mb-4">
                <View
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 9999,
                    alignItems: 'center',
                    justifyContent: 'center',
                    marginRight: 12,
                    backgroundColor: midnightEmber.accent[100],
                  }}
                >
                  <Ionicons name="location" size={20} color={midnightEmber.accent[500]} />
                </View>
                <Text variant="h3" color="inverse">
                  {t('onboarding.section_location')}
                </Text>
              </View>
            </AnimatedCard>

            <AnimatedCard delay={300} duration={400}>
              <Card
                forceDark
                variant="filled"
                padding="lg"
                className="mb-5"
                style={{ backgroundColor: midnightEmber.map.bg.surface }}
              >
                <View ref={fieldRef('province')} collapsable={false}>
                <SelectField
                  label={t('onboarding.province')}
                  value={province}
                  options={CUBA_PROVINCES}
                  onSelect={handleProvinceChange}
                  placeholder={t('onboarding.select_province')}
                  error={errors.province}
                />
                </View>
                <View ref={fieldRef('municipality')} collapsable={false}>
                <SelectField
                  label={t('onboarding.municipality')}
                  value={municipality}
                  options={municipalities}
                  onSelect={setMunicipality}
                  placeholder={t('onboarding.select_municipality')}
                  error={errors.municipality}
                />
                </View>
                <View ref={fieldRef('address')} collapsable={false}>
                <Input
                  ref={inputRef('address')}
                  label={t('onboarding.address')}
                  placeholder={t('onboarding.address_placeholder')}
                  value={address}
                  onChangeText={setAddress}
                  error={errors.address}
                  variant="dark"
                  multiline
                  numberOfLines={2}
                />
                </View>
              </Card>
            </AnimatedCard>

            {/* ─── Section 3: Background ─── */}
            <AnimatedCard delay={400} duration={400}>
              <View className="flex-row items-center mb-4">
                <View
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 9999,
                    alignItems: 'center',
                    justifyContent: 'center',
                    marginRight: 12,
                    backgroundColor: midnightEmber.accent[100],
                  }}
                >
                  <Ionicons name="shield-checkmark" size={20} color={midnightEmber.accent[500]} />
                </View>
                <Text variant="h3" color="inverse">
                  {t('onboarding.section_background')}
                </Text>
              </View>
            </AnimatedCard>

            <AnimatedCard delay={500} duration={400}>
              <Card
                forceDark
                variant="filled"
                padding="lg"
                className="mb-5"
                style={{ backgroundColor: midnightEmber.map.bg.surface }}
              >
                <View className="flex-row items-center justify-between mb-2">
                  <View className="flex-1 mr-3">
                    <Text variant="body" color="inverse">
                      {t('onboarding.criminal_record')}
                    </Text>
                    {/* UX: antecedentes is a sensitive question. Without a
                         why-we-ask line, some drivers bail out assuming it
                         disqualifies them. It doesn't — declaring honestly
                         just changes the review timeline. */}
                    <Text variant="caption" color="secondary" className="mt-1" style={{ color: midnightEmber.map.text.secondary }}>
                      {t('onboarding.criminal_record_hint', {
                        defaultValue: 'Requisito de verificación. Declarar antecedentes no te descalifica automáticamente.',
                      })}
                    </Text>
                  </View>
                  <Switch
                    value={hasCriminalRecord}
                    onValueChange={setHasCriminalRecord}
                    accessibilityLabel={t('onboarding.criminal_record')}
                  />
                </View>
                {hasCriminalRecord && (
                  <View className="mt-3">
                    <Input
                      label={t('onboarding.criminal_record_details')}
                      placeholder={t('onboarding.criminal_record_details_placeholder')}
                      value={criminalDetails}
                      onChangeText={setCriminalDetails}
                      variant="dark"
                      multiline
                      numberOfLines={3}
                    />
                  </View>
                )}
              </Card>
            </AnimatedCard>

            {/* ─── Invite code (optional) ─── */}
            <AnimatedCard delay={550} duration={400}>
              <Card
                forceDark
                variant="filled"
                padding="lg"
                className="mb-5"
                style={{ backgroundColor: midnightEmber.map.bg.surface }}
              >
                {inviteApplied ? (
                  <View className="flex-row items-center">
                    <Ionicons name="checkmark-circle" size={20} color={midnightEmber.state.success} />
                    <Text variant="bodySmall" color="inverse" className="ml-2 flex-1">
                      {inviteApplied === 'source'
                        ? inviteSourceAppliedText
                        : t('onboarding.referral_applied_title', { defaultValue: 'Código de referido aplicado' })}
                    </Text>
                  </View>
                ) : (
                  <>
                    <Text variant="body" color="inverse">
                      {tc('profile.invite_code_label', { defaultValue: 'Código de invitación (opcional)' })}
                    </Text>
                    <Text variant="caption" color="secondary" className="mt-1" style={{ color: midnightEmber.map.text.secondary }}>
                      {tc('profile.invite_code_hint', { defaultValue: '¿Te lo dio un amigo o lo viste en redes? Escríbelo aquí.' })}
                    </Text>
                    <View className="mt-3" onLayout={revealField}>
                      <Input
                        label=""
                        placeholder={tc('profile.invite_code_placeholder', { defaultValue: 'Ej.: TRICI123' })}
                        value={inviteCode}
                        onChangeText={setInviteCode}
                        autoCapitalize="characters"
                        variant="dark"
                      />
                      {inviteCode.trim().length > 0 && (
                        <Button
                          title={tc('profile.referral_apply', { defaultValue: 'Aplicar código' })}
                          variant="outline"
                          size="sm"
                          forceDark
                          onPress={handleApplyInviteCode}
                          loading={inviteApplying}
                          disabled={inviteApplying}
                          className="mt-2"
                        />
                      )}
                    </View>
                  </>
                )}
              </Card>
            </AnimatedCard>

            {/* ─── Next Button ─── */}
            <AnimatedCard delay={600} duration={400}>
              <Button
                title={t('common:next', { defaultValue: 'Siguiente' })}
                size="lg"
                fullWidth
                onPress={handleNext}
                loading={sendingCode}
                disabled={sendingCode}
                forceDark
                className="mt-2 mb-8"
              />
            </AnimatedCard>

            {/* BUG-299: escape hatch — driver can switch accounts at any
                onboarding step. Without this they're trapped after OTP. */}
            <SwitchAccountFooter />
          </View>
          </View>
        </ScrollView>
      </View>

      {/* ─── Phone OTP verification (OAuth signups) ─── */}
      <Modal
        visible={otpVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setOtpVisible(false)}
      >
        {/* TG-479: nothing moved this window, so on Android «Cambiar número» stayed under the keyboard.
            It centers in what the keyboard leaves free, and scrolls when it does not fit there. */}
        <KeyboardAwareView style={{ backgroundColor: 'rgba(0,0,0,0.6)' }}>
          <ScrollView
            contentContainerStyle={{
              flexGrow: 1,
              justifyContent: 'center',
              paddingHorizontal: 24,
              paddingTop: 24,
              // The keyboard is told without the navigation bar, and this window goes down behind it.
              paddingBottom: 24 + insets.bottom,
            }}
            keyboardShouldPersistTaps="handled"
          >
          <View
            style={{
              backgroundColor: midnightEmber.map.bg.surface,
              borderRadius: 20,
              padding: 24,
              borderWidth: 1,
              borderColor: midnightEmber.map.line.hairline,
              maxWidth: 420,
              width: '100%',
              alignSelf: 'center',
            }}
          >
            <View className="flex-row items-center mb-3">
              <View
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 9999,
                  alignItems: 'center',
                  justifyContent: 'center',
                  marginRight: 12,
                  backgroundColor: midnightEmber.accent[100],
                }}
              >
                <Ionicons name="shield-checkmark-outline" size={20} color={midnightEmber.accent[500]} />
              </View>
              <Text variant="h3" color="inverse">
                {tc('auth.otp_title')}
              </Text>
            </View>
            <Text variant="bodySmall" color="secondary" className="mb-5" style={{ color: midnightEmber.map.text.secondary }}>
              {tc('auth.otp_subtitle', { phone: formatPhoneForDisplay(pendingPhone) })}
            </Text>

            <Input
              placeholder="000000"
              keyboardType="number-pad"
              maxLength={6}
              value={otpCode}
              onChangeText={(v) => {
                // UX: clear stale error as the user retypes — same pattern
                // as the rest of the auth flow.
                if (otpError) setOtpError('');
                setOtpCode(v);
              }}
              variant="dark"
              autoFocus
            />

            {otpError ? (
              <Text variant="bodySmall" color="error" style={{ color: colors.error.onDark }} className="mb-2">{otpError}</Text>
            ) : null}

            <Button
              title={tc('auth.verify')}
              onPress={handleVerifyOtp}
              loading={otpLoading}
              disabled={otpCode.length !== 6 || otpLoading}
              forceDark
              fullWidth
              size="lg"
              className="mt-1"
            />
            <Button
              title={
                resendTimer > 0
                  ? tc('auth.resend_in', { seconds: resendTimer })
                  : tc('auth.resend_code')
              }
              variant="ghost"
              onPress={handleResendOtp}
              disabled={resendTimer > 0 || otpLoading}
              forceDark
              className="mt-3"
              fullWidth
            />
            <Button
              title={tc('auth.change_number')}
              variant="ghost"
              onPress={() => {
                setOtpVisible(false);
                setOtpCode('');
                setOtpError('');
              }}
              disabled={otpLoading}
              forceDark
              className="mt-1"
              fullWidth
            />
          </View>
          </ScrollView>
        </KeyboardAwareView>
      </Modal>
    </Screen>
  );
}
