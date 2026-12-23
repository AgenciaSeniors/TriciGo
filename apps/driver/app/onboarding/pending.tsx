import React, { useEffect, useCallback, useRef, useState } from 'react';
import { AppState, View, Pressable, Linking, ActivityIndicator } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import Toast from 'react-native-toast-message';
import { Screen } from '@tricigo/ui/Screen';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { useTranslation } from '@tricigo/i18n';
import { midnightEmber } from '@tricigo/theme';
import { assistantService, authService, driverService, walletService, useSupportPhones } from '@tricigo/api';
import { orderSupportPhones, primarySupportPhone, supportWhatsAppUrl } from '@tricigo/utils';
import { useDriverStore } from '@/stores/driver.store';
import { useAuthStore } from '@/stores/auth.store';
import { useLogout } from '@/hooks/useLogout';
import { useSupportPhone } from '@/hooks/useSupportPhone';
import { useAssistantEntry } from '@/hooks/useAssistant';
import { AssistantCard } from '@/components/assistant/AssistantEntry';
import { NotificationPermissionSheet } from '@/components/NotificationPermissionSheet';
import { useOnboardingStore } from '@/stores/onboarding.store';
import { hasSubmittedApplication, missingOnboardingStep } from '@/utils/onboardingProgress';

export default function PendingScreen() {
  const userId = useAuthStore(s => s.user?.id);
  const session = useAuthStore(s => s.sessionGeneration);
  return <ApplicationStatus key={session + ':' + userId} userId={userId} />;
}

function ApplicationStatus({ userId }: { userId?: string }) {
  const { t } = useTranslation('driver');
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
  const storedStatus = useDriverStore(s => s.profile?.user_id === userId ? s.profile?.status : undefined);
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
  const assistant = useAssistantEntry();
  // These screens scroll: with the card, a long reason or big letters, the buttons do not fit in a small phone.
  const assistantCard = assistant ? <AssistantCard dark registering title={t(driverStatus === 'suspended' ? 'assistant.entry_account' : 'assistant.entry_register')} character={assistant.character} /> : null;

  const left = useRef(false);
  const stopWatching = useRef<(() => void) | null>(null);
  useFocusEffect(useCallback(() => {
    stopWatching.current?.();
    if (!userId || left.current) return;
    const session = useAuthStore.getState().sessionGeneration;
    let active = AppState.currentState !== 'background' && AppState.currentState !== 'inactive';
    let generation = 0;
    let interval: ReturnType<typeof setInterval> | undefined;
    let outstanding = 0;
    let started = 0;

    const check = async () => {
      if (!active || left.current) return;
      const auth = useAuthStore.getState();
      if (auth.sessionUserId !== undefined && auth.sessionUserId !== userId) return;
      // One overlapping poll lets a newer approval through even when the
      // first read hangs. Give a slow replacement two full ticks to finish.
      if (outstanding >= 2 && Date.now() - started < 45000) return;
      const mine = ++generation;
      const initial = useDriverStore.getState().profile;
      outstanding++;
      started = Date.now();
      const current = () => {
        const now = useAuthStore.getState();
        return active && !left.current && mine === generation && now.user?.id === userId
          && now.sessionGeneration === session && useDriverStore.getState().profile === initial;
      };
      try {
        const profile = await driverService.getProfile(userId);
        if (!current()) return;
        if (!profile) {
          // An empty read without a session is not evidence of an unsent application.
          if (initial?.user_id === userId && hasSubmittedApplication(initial.status)) return;
          const signedIn = await authService.getSession();
          if (!current() || signedIn?.user.id !== userId) return;
        } else if (profile.user_id !== userId) return;
        if (!profile || !hasSubmittedApplication(profile.status)) {
          left.current = true;
          goToMissingStep();
          return;
        }
        if (profile.status === 'approved') {
          left.current = true;
          setProfile(profile);
          router.replace('/(tabs)');
          return;
        }
        setDriverStatus(profile.status);
        if (profile.status !== 'rejected') setRejectionReason(null);
        setSuspensionReason(profile.status === 'suspended'
          ? (profile as { suspended_reason?: string }).suspended_reason ?? null : null);
        if (profile.status === 'rejected') {
          // The team's reason, from the driver's own application (00801). It read admin_actions, which
          // a driver cannot read, so it never showed. If this read fails, the one on screen stays.
          const application = await assistantService.getMyApproval();
          if (current()) setRejectionReason(application?.reason ?? null);
        }
      } catch {
        // Keep the previous application on screen until a successful read.
      } finally {
        if (mine === generation) outstanding = 0;
      }
    };
    function pause() {
      active = false;
      generation++;
      outstanding = 0;
      clearInterval(interval);
    }
    function resume() {
      active = true;
      void check();
      clearInterval(interval);
      interval = setInterval(() => { void check(); }, 15000);
    }
    if (active) resume();
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') pause();
      else if (!active) resume();
    });
    const stop = () => {
      pause();
      subscription.remove();
      stopWatching.current = null;
    };
    stopWatching.current = stop;
    return () => stopWatching.current?.();
  }, [userId, setProfile, goToMissingStep]));

  if (driverStatus === 'checking') {
    return (
      <Screen edges={['left', 'right', 'bottom']} bg="dark" statusBarStyle="light-content">
        <View className="flex-1 justify-center items-center">
          <ActivityIndicator
            size="large"
            color={midnightEmber.accent[500]}
            accessibilityLabel={t('common:loading', { defaultValue: 'Cargando...' })}
          />
        </View>
      </Screen>
    );
  }

  // ── Rejected screen ──
  if (driverStatus === 'rejected') {
    return (
      <Screen scroll edges={['left', 'right', 'bottom']} bg="dark" statusBarStyle="light-content">
        <View className="flex-1 justify-center items-center px-8 py-6">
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
            {assistantCard}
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
      <Screen scroll edges={['left', 'right', 'bottom']} bg="dark" statusBarStyle="light-content">
        <View className="flex-1 justify-center items-center px-8 py-6">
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
          <View className="w-full mt-8 gap-3">
            {assistantCard}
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
    <Screen scroll edges={['left', 'right', 'bottom']} bg="dark" statusBarStyle="light-content">
      <View className="flex-1 justify-center items-center px-8 py-6">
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

        {/* UX: give the driver something to do while they wait. Without
             these two actions, the screen was a dead end — they couldn't
             contact support, couldn't log out to try a different email,
             nothing. */}
        <View className="w-full mt-10 gap-3">
          {assistantCard}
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
              {t('onboarding.switch_account', { defaultValue: 'Cerrar sesión' })}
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
