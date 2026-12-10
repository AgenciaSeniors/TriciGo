import React, { useEffect, useCallback, useState } from 'react';
import { View, Pressable, Linking, ActivityIndicator } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import Toast from 'react-native-toast-message';
import { Screen } from '@tricigo/ui/Screen';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { Input } from '@tricigo/ui/Input';
import { useTranslation } from '@tricigo/i18n';
import { midnightEmber } from '@tricigo/theme';
import { authService, driverService, referralService, walletService, useSupportPhones } from '@tricigo/api';
import { orderSupportPhones, primarySupportPhone, supportWhatsAppUrl } from '@tricigo/utils';
import { useDriverStore } from '@/stores/driver.store';
import { useAuthStore } from '@/stores/auth.store';
import { useLogout } from '@/hooks/useLogout';
import { useSupportPhone } from '@/hooks/useSupportPhone';
import { NotificationPermissionSheet } from '@/components/NotificationPermissionSheet';
import { inviteCodeErrorMessage } from '@/utils/inviteCode';
import { useOnboardingStore } from '@/stores/onboarding.store';
import { hasSubmittedApplication, missingOnboardingStep } from '@/utils/onboardingProgress';

export default function PendingScreen() {
  const { t } = useTranslation('driver');
  const user = useAuthStore((s) => s.user);
  // Support WhatsApp / phone: the operator on shift when the server names one (00683),
  // else the first of the numbers set in platform_config (00682). Never empty.
  const { phone: contactPhone } = useSupportPhone();
  const configPhones = useSupportPhones();
  const supportPhone = primarySupportPhone(orderSupportPhones(contactPhone, configPhones));
  const setProfile = useDriverStore((s) => s.setProfile);
  // TG-72: this screen is only for a driver who sent the application. Until the
  // status is known it shows a spinner, never "Estamos revisando tu solicitud";
  // with nothing sent it goes to the onboarding step that is missing. Only the
  // server says that nothing was sent: the stored status can be from before.
  const storedStatus = useDriverStore((s) => s.profile?.status);
  const [driverStatus, setDriverStatus] = useState<string>(
    hasSubmittedApplication(storedStatus) ? storedStatus! : 'checking',
  );
  const goToMissingStep = useCallback(() => {
    router.replace(missingOnboardingStep(useOnboardingStore.getState()));
  }, []);
  const [rejectionReason, setRejectionReason] = useState<string | null>(null);
  const [suspensionReason, setSuspensionReason] = useState<string | null>(null);

  // UX: give drivers who are stuck waiting / rejected / suspended a
  // quick way out. Previous screens dead-ended them.
  const openSupport = useCallback(() => {
    const msg = t('onboarding.support_prefill', { defaultValue: 'Hola, necesito ayuda con mi cuenta de conductor.' });
    Linking.openURL(supportWhatsAppUrl(supportPhone, msg))
      .catch(() => Linking.openURL(`tel:${supportPhone}`).catch(() => {}));
  }, [t, supportPhone]);

  // Drivers WhatsApp community group. The admin sets the invite link in
  // platform_config (driver_whatsapp_group_url); while it waits for approval
  // is a good moment to let the driver join. Hidden if the key is unset.
  const [whatsappGroupUrl, setWhatsappGroupUrl] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    walletService.getConfigValue('driver_whatsapp_group_url')
      .then((raw) => {
        if (cancelled) return;
        const url = String(raw ?? '').replace(/^"+|"+$/g, '').trim();
        setWhatsappGroupUrl(url.startsWith('https://') ? url : null);
      })
      .catch(() => { /* key absent / RPC error → button stays hidden */ });
    return () => { cancelled = true; };
  }, []);
  const openWhatsappGroup = useCallback(() => {
    if (!whatsappGroupUrl) return;
    Linking.openURL(whatsappGroupUrl).catch(() => {});
  }, [whatsappGroupUrl]);

  // BUG-299: shared logout hook — same logic now used by SwitchAccountFooter
  // in personal-info / vehicle-info / documents / review.
  const doLogout = useLogout();

  // Invite code reminder (marketing audit 2026-07-02, 00619): the same
  // optional "Código de invitación" as the personal-info step — an
  // acquisition code (influencer, QR bag, driver group) or a friend's
  // referral code. Since 00615 the driver-referral bonus pays on the driver's
  // FIRST COMPLETED RIDE, and a code applied after the driver has already
  // completed rides never pays, so the wait for approval is a good last
  // moment to ask. Hidden once a code is applied.
  const [hasReferral, setHasReferral] = useState(true); // assume yes until checked (avoids flicker)
  const [referralInput, setReferralInput] = useState('');
  const [referralApplying, setReferralApplying] = useState(false);

  useEffect(() => {
    if (!user?.id) return;
    let cancelled = false;
    referralService.hasBeenReferred(user.id)
      .then((referred) => { if (!cancelled) setHasReferral(referred); })
      .catch(() => { /* keep hidden on error */ });
    return () => { cancelled = true; };
  }, [user?.id]);

  const handleApplyReferral = useCallback(async () => {
    if (!user?.id || !referralInput.trim() || referralApplying) return;
    setReferralApplying(true);
    try {
      const result = await referralService.applyInviteCode(user.id, referralInput.trim());
      setHasReferral(true);
      Toast.show(
        result.kind === 'source'
          ? {
              type: 'success',
              text1: t('profile.invite_code_source_applied', {
                ns: 'common',
                defaultValue: '¡Gracias! Ya sabemos cómo nos conociste.',
              }),
            }
          : {
              type: 'success',
              text1: t('onboarding.referral_applied_title', { defaultValue: 'Código de referido aplicado' }),
              text2: t('onboarding.referral_applied_body', { defaultValue: 'El bono se acreditará cuando completes tu primer viaje.' }),
            },
      );
    } catch (err) {
      Toast.show({
        type: 'error',
        text1: t('onboarding.referral_error', { defaultValue: 'No se pudo aplicar el código' }),
        text2: inviteCodeErrorMessage(
          err,
          t('profile.invite_code_invalid', {
            ns: 'common',
            defaultValue: 'Ese código no existe. Revísalo o deja el campo vacío.',
          }),
        ),
      });
    } finally {
      setReferralApplying(false);
    }
  }, [user?.id, referralInput, referralApplying, t]);

  const checkStatus = useCallback(async () => {
    if (!user?.id) return;
    try {
      const profile = await driverService.getProfile(user.id);
      if (!profile) {
        // No row is not proof that nothing was sent: a request without a
        // session also gets none (RLS), not an error. It counts only with a
        // session and with no sent application known here.
        if (hasSubmittedApplication(useDriverStore.getState().profile?.status)) return;
        if (!(await authService.getSession())) return;
        goToMissingStep();
        return;
      }
      if (!hasSubmittedApplication(profile.status)) {
        goToMissingStep();
        return;
      }

      setDriverStatus(profile.status);

      if (profile.status === 'approved') {
        setProfile(profile);
        router.replace('/(tabs)');
        return;
      }

      if (profile.status === 'rejected') {
        // Fetch rejection reason from admin_actions
        try {
          const { getSupabaseClient } = await import('@tricigo/api');
          const supabase = getSupabaseClient();
          const { data: actions } = await supabase
            .from('admin_actions')
            .select('reason')
            .eq('target_id', profile.id)
            .eq('action', 'reject_driver')
            .order('created_at', { ascending: false })
            .limit(1);
          setRejectionReason(actions?.[0]?.reason ?? null);
        } catch {
          setRejectionReason(null);
        }
      }

      if (profile.status === 'suspended') {
        setSuspensionReason((profile as any).suspended_reason ?? null);
      }
    } catch {
      // Ignore — will retry
    }
  }, [user?.id, setProfile, goToMissingStep]);

  // Poll every 15 seconds
  useEffect(() => {
    checkStatus();
    const interval = setInterval(checkStatus, 15000);
    return () => clearInterval(interval);
  }, [checkStatus]);

  if (driverStatus === 'checking') {
    return (
      <Screen bg="dark" statusBarStyle="light-content">
        <View className="flex-1 justify-center items-center">
          <ActivityIndicator
            size="large"
            color={midnightEmber.accent[500]}
            accessibilityLabel={t('common:loading', { defaultValue: 'Cargando…' })}
          />
        </View>
      </Screen>
    );
  }

  // ── Rejected screen ──
  if (driverStatus === 'rejected') {
    return (
      <Screen bg="dark" statusBarStyle="light-content">
        <View className="flex-1 justify-center items-center px-8">
          <View
            className="w-20 h-20 rounded-full items-center justify-center mb-4"
            style={{ backgroundColor: `${midnightEmber.state.danger}33` }}
          >
            <Ionicons name="close-circle" size={60} color={midnightEmber.state.danger} />
          </View>
          <Text variant="h3" color="inverse" className="mt-2 text-center">
            {t('onboarding.rejected_title', { defaultValue: 'Solicitud rechazada' })}
          </Text>
          <Text variant="body" color="inverse" className="mt-3 text-center opacity-60">
            {t('onboarding.rejected_description', { defaultValue: 'Tu solicitud de conductor no fue aprobada. Revisa tus documentos y contacta soporte si tienes preguntas.' })}
          </Text>
          {rejectionReason && (
            <View
              className="mt-4 rounded-xl px-4 py-3"
              style={{ backgroundColor: `${midnightEmber.state.danger}1A` }}
            >
              <Text
                variant="bodySmall"
                className="text-center"
                style={{ color: midnightEmber.state.danger }}
              >
                {rejectionReason}
              </Text>
            </View>
          )}
          {/* UX: actionable CTAs — previously drivers were told to
               "contact support" but had no button to do so, and no way
               to resubmit. Both paths now live here. */}
          <View className="w-full mt-8 gap-3">
            <Button
              title={t('onboarding.resubmit_docs', { defaultValue: 'Volver a subir documentos' })}
              size="lg"
              fullWidth
              onPress={() => router.replace('/onboarding/documents')}
            />
            <Button
              title={t('onboarding.contact_support', { defaultValue: 'Contactar soporte' })}
              variant="outline"
              size="lg"
              fullWidth
              forceDark
              onPress={openSupport}
            />
          </View>
        </View>
      </Screen>
    );
  }

  // ── Suspended screen ──
  if (driverStatus === 'suspended') {
    return (
      <Screen bg="dark" statusBarStyle="light-content">
        <View className="flex-1 justify-center items-center px-8">
          <View
            className="w-20 h-20 rounded-full items-center justify-center mb-4"
            style={{ backgroundColor: `${midnightEmber.state.warning}33` }}
          >
            <Ionicons name="warning" size={60} color={midnightEmber.state.warning} />
          </View>
          <Text variant="h3" color="inverse" className="mt-2 text-center">
            {t('onboarding.suspended_title', { defaultValue: 'Cuenta suspendida' })}
          </Text>
          <Text variant="body" color="inverse" className="mt-3 text-center opacity-60">
            {t('onboarding.suspended_description', { defaultValue: 'Tu cuenta de conductor ha sido suspendida temporalmente.' })}
          </Text>
          {suspensionReason && (
            <View
              className="mt-4 rounded-xl px-4 py-3"
              style={{ backgroundColor: `${midnightEmber.state.warning}1A` }}
            >
              <Text
                variant="bodySmall"
                className="text-center"
                style={{ color: midnightEmber.state.warning }}
              >
                {suspensionReason}
              </Text>
            </View>
          )}
          <View className="w-full mt-8">
            <Button
              title={t('onboarding.contact_support', { defaultValue: 'Contactar soporte' })}
              size="lg"
              fullWidth
              onPress={openSupport}
            />
          </View>
        </View>
      </Screen>
    );
  }

  // ── Under review screen (default) ──
  return (
    <Screen bg="dark" statusBarStyle="light-content">
      <View className="flex-1 justify-center items-center px-8">
        <Ionicons name="time-outline" size={80} color={midnightEmber.accent[500]} />
        <Text variant="h3" color="inverse" className="mt-6 text-center">
          {t('onboarding.pending_review')}
        </Text>
        <Text variant="body" color="inverse" className="mt-3 text-center opacity-60">
          {t('onboarding.pending_review_description')}
        </Text>
        {/* UX: concrete time window makes the wait feel bounded.
             Drivers otherwise refresh every 5 minutes and give up. */}
        <View
          className="mt-5 border rounded-xl px-4 py-2"
          style={{
            backgroundColor: midnightEmber.accent.glow,
            borderColor: `${midnightEmber.accent[500]}4D`,
          }}
        >
          <Text variant="caption" style={{ color: midnightEmber.accent[200] }}>
            {t('onboarding.pending_sla', { defaultValue: 'Tiempo promedio: 24 horas hábiles' })}
          </Text>
        </View>
        <Text variant="caption" color="inverse" className="mt-4 opacity-30">
          {t('onboarding.checking_status', { defaultValue: 'Verificando estado automáticamente...' })}
        </Text>

        {/* Invite code entry — a friend's referral only pays if the code is
             applied before the driver's first completed ride (00615). */}
        {!hasReferral && (
          <View
            className="w-full mt-6 rounded-xl px-4 py-3"
            style={{ backgroundColor: midnightEmber.map.bg.surface }}
          >
            <Text variant="bodySmall" color="inverse">
              {t('profile.invite_code_label', { ns: 'common', defaultValue: 'Código de invitación (opcional)' })}
            </Text>
            <Text variant="caption" className="mt-1 opacity-60" style={{ color: midnightEmber.map.text.secondary }}>
              {t('profile.invite_code_hint', { ns: 'common', defaultValue: '¿Te lo dio un amigo o lo viste en redes? Escríbelo aquí.' })}
            </Text>
            <View className="mt-2">
              <Input
                label=""
                placeholder={t('profile.invite_code_placeholder', { ns: 'common', defaultValue: 'Ej.: TRICI123' })}
                value={referralInput}
                onChangeText={setReferralInput}
                autoCapitalize="characters"
                variant="dark"
              />
              {referralInput.trim().length > 0 && (
                <Button
                  title={t('onboarding.referral_apply', { defaultValue: 'Aplicar código' })}
                  variant="outline"
                  size="sm"
                  forceDark
                  onPress={handleApplyReferral}
                  loading={referralApplying}
                  disabled={referralApplying}
                  className="mt-2"
                />
              )}
            </View>
          </View>
        )}

        {/* UX: give the driver something to do while they wait. Without
             these two actions, the screen was a dead end — they couldn't
             contact support, couldn't log out to try a different email,
             nothing. */}
        <View className="w-full mt-10 gap-3">
          {whatsappGroupUrl && (
            <Button
              title={t('onboarding.whatsapp_group_join', { defaultValue: 'Unirme al grupo de WhatsApp' })}
              variant="primary"
              size="lg"
              fullWidth
              forceDark
              onPress={openWhatsappGroup}
            />
          )}
          <Button
            title={t('onboarding.contact_support', { defaultValue: 'Contactar soporte' })}
            variant="outline"
            size="lg"
            fullWidth
            forceDark
            onPress={openSupport}
          />
          <Pressable onPress={doLogout} hitSlop={10} className="py-2">
            <Text variant="caption" style={{ color: midnightEmber.map.text.tertiary, textAlign: 'center' }}>
              {t('onboarding.switch_account', { defaultValue: 'Cambiar de cuenta' })}
            </Text>
          </Pressable>
        </View>
      </View>

      {/* The soft-ask belongs here and not earlier in onboarding: waiting
          for approval is the first moment a push has an obvious payoff
          ("we'll tell you the second you're approved"). The (tabs) layout
          mounts the same sheet for drivers who are already working — a
          driver stuck in onboarding never reaches that one. */}
      <NotificationPermissionSheet context="pending" />
    </Screen>
  );
}
