// ============================================================
// Recuperar mi cuenta (00706).
//
// The driver came in with a new number (or Google), and the carnet they typed in
// "Datos personales" is already on their old account, which has a confirmed
// e-mail. A code goes to that e-mail; with it, move-driver-phone deletes the empty
// account the person is in now, moves its number to the old one, and hands back a
// one-time sign-in for the old account. Balance, rides and documents never move:
// they were always on the old account.
// ============================================================
import React, { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import Toast from 'react-native-toast-message';
import { Screen } from '@tricigo/ui/Screen';
import { Text } from '@tricigo/ui/Text';
import { Input } from '@tricigo/ui/Input';
import { Button } from '@tricigo/ui/Button';
import { useTranslation } from '@tricigo/i18n';
import { authService, driverService } from '@tricigo/api';
import { emailCodeErrorKey, isValidOTP } from '@tricigo/utils';
import { colors, midnightEmber } from '@tricigo/theme';
import { useLogout } from '@/hooks/useLogout';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import { useOnboardingStore } from '@/stores/onboarding.store';
import { useOpenSupportWhatsApp } from '@/hooks/useOpenSupportWhatsApp';

type Stage = 'idle' | 'sent' | 'manual_login' | 'signin_failed';

export default function RecoverAccountScreen() {
  const { t } = useTranslation('driver');
  const params = useLocalSearchParams<{ identity?: string; email?: string }>();
  const identity = typeof params.identity === 'string' ? params.identity : '';
  const [emailMasked, setEmailMasked] = useState(typeof params.email === 'string' ? params.email : '');
  const [stage, setStage] = useState<Stage>('idle');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [resendIn, setResendIn] = useState(0);
  const logout = useLogout();
  const support = useOpenSupportWhatsApp();

  useEffect(() => {
    if (resendIn <= 0) return;
    const id = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(id);
  }, [resendIn]);

  const describe = (err: unknown) => {
    const e = err as { code?: string; attemptsLeft?: number } | null;
    const key = emailCodeErrorKey(e?.code);
    if (e?.code === 'wrong_code' && typeof e.attemptsLeft === 'number') {
      return t('email_code.error_wrong_left', {
        count: e.attemptsLeft,
        defaultValue: 'Ese código no es. Te quedan {{count}} intentos.',
      });
    }
    return t(key, { defaultValue: t('email_code.error_generic', { defaultValue: 'No se pudo. Intenta de nuevo.' }) });
  };

  const sendCode = async () => {
    setError('');
    setBusy(true);
    try {
      const { emailMasked: masked } = await authService.sendRecoveryCode(identity);
      if (masked) setEmailMasked(masked);
      setStage('sent');
      setResendIn(60);
    } catch (err) {
      // A code went out less than a minute ago: it is still good, just type it.
      if ((err as { code?: string } | null)?.code === 'cooldown') {
        setStage('sent');
        setResendIn(60);
      } else {
        setError(describe(err));
      }
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    setError('');
    if (!isValidOTP(code)) {
      setError(t('email_code.error_format', { defaultValue: 'El código tiene 6 números.' }));
      return;
    }
    setBusy(true);
    try {
      const { signedIn, phoneMoved, userId, hadLink } = await authService.recoverDriverAccount(identity, code);
      if (signedIn && userId) {
        // The stores still hold the deleted account (its draft profile), and the auth
        // listener loads the new one only later: route on the old account's own profile,
        // or the root layout sends an approved driver back into the registration form.
        useOnboardingStore.getState().reset();
        const [result, me] = await Promise.all([
          driverService.getProfileResilient(userId),
          authService.getCurrentUser().catch(() => null),
        ]);
        if (me) useAuthStore.getState().setUser(me);
        Toast.show({ type: 'success', text1: t('recover.done', { defaultValue: 'Listo, ya estás en tu cuenta.' }), visibilityTime: 3000 });
        if (!result.ok) {
          // The old account's profile did not load (a bad connection). Never route on the
          // deleted account's draft: drop it and let the root layout hold its spinner and
          // retry; the auth listener loads the old account and the layout routes from it.
          useDriverStore.getState().reset();
          useDriverStore.getState().setProfileError();
          return;
        }
        const profile = result.profile;
        useDriverStore.getState().setProfile(profile);
        if (!profile || profile.status === 'pending_verification') router.replace('/onboarding/personal-info');
        else if (profile.status === 'approved') router.replace('/(tabs)');
        else router.replace('/onboarding/pending');
        return;
      }
      if (phoneMoved) setStage('manual_login');
      else if (hadLink) setStage('signin_failed');
      else setError(t('recover.error_no_way_back', { defaultValue: 'No podemos pasarte a tu cuenta desde aquí. Escríbenos por WhatsApp.' }));
    } catch (err) {
      setError(describe(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen bg="dark" statusBarStyle="light-content" padded>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ flexGrow: 1, paddingTop: 16 }} keyboardShouldPersistTaps="handled">
          <View style={{ alignItems: 'center', marginBottom: 16 }}>
            <Ionicons name="key-outline" size={48} color={colors.brand.orange} />
          </View>

          {stage === 'manual_login' || stage === 'signin_failed' ? (
            <>
              <Text variant="h3" color="inverse" className="mb-2 text-center">
                {stage === 'manual_login'
                  ? t('recover.moved_title', { defaultValue: 'Tu cuenta ya tiene tu número nuevo' })
                  : t('recover.signin_failed_title', { defaultValue: 'Tu cuenta ya está lista' })}
              </Text>
              <Text variant="body" className="mb-6 text-center" style={{ color: midnightEmber.map.text.secondary }}>
                {stage === 'manual_login'
                  ? t('recover.login_with_new_number', {
                      defaultValue: 'Cierra sesión y entra con tu número nuevo: vas a llegar a tu cuenta de siempre.',
                    })
                  : t('recover.signin_failed_body', {
                      defaultValue: 'Se cortó la conexión al entrar. Cierra sesión y entra con el correo donde te llegó el código, con «Continuar con Google» o con «Entrar con mi correo»: vas a llegar a tu cuenta de siempre.',
                    })}
              </Text>
              <Button
                title={t('recover.go_login', { defaultValue: 'Cerrar sesión y entrar' })}
                onPress={() => { logout().catch(() => {}); }}
                fullWidth
                size="lg"
                forceDark
              />
            </>
          ) : (
            <>
              <Text variant="h3" color="inverse" className="mb-2 text-center">
                {t('recover.title', { defaultValue: 'Recuperar mi cuenta' })}
              </Text>
              <Text variant="body" className="mb-6 text-center" style={{ color: midnightEmber.map.text.secondary }}>
                {stage === 'sent'
                  ? t('recover.sent', {
                      email: emailMasked,
                      defaultValue: 'Te mandamos un código a {{email}}. Escríbelo aquí. Vence en 10 minutos.',
                    })
                  : t('recover.intro', {
                      email: emailMasked,
                      defaultValue: 'Te vamos a mandar un código al correo de tu cuenta ({{email}}). Con ese código entras a tu cuenta de siempre: tu saldo, tus viajes y tus documentos siguen igual.',
                    })}
              </Text>

              {stage === 'sent' && (
                <Input
                  placeholder="123456"
                  keyboardType="number-pad"
                  maxLength={6}
                  value={code}
                  onChangeText={(v) => { setCode(v.replace(/\D/g, '')); if (error) setError(''); }}
                  variant="dark"
                  autoFocus
                  accessibilityLabel={t('recover.code_label', { defaultValue: 'Código del correo' })}
                />
              )}

              {error ? (
                <Text variant="bodySmall" color="error" className="mt-2">
                  {error}
                </Text>
              ) : null}

              {stage === 'sent' ? (
                <>
                  <Button
                    title={t('recover.submit', { defaultValue: 'Recuperar mi cuenta' })}
                    onPress={submit}
                    loading={busy}
                    disabled={busy || code.length !== 6}
                    fullWidth
                    size="lg"
                    forceDark
                    className="mt-4"
                  />
                  <Button
                    title={resendIn > 0
                      ? t('recover.resend_in', { count: resendIn, defaultValue: 'Mandar otro código en {{count}} s' })
                      : t('recover.resend', { defaultValue: 'Mandar otro código' })}
                    variant="ghost"
                    onPress={sendCode}
                    disabled={busy || resendIn > 0}
                    fullWidth
                    forceDark
                    className="mt-1"
                  />
                </>
              ) : (
                <Button
                  title={t('recover.send', { defaultValue: 'Mandarme el código' })}
                  onPress={sendCode}
                  loading={busy}
                  disabled={busy || !identity}
                  fullWidth
                  size="lg"
                  forceDark
                  className="mt-2"
                />
              )}

              <Button
                title={t('signup_conflict.support', { defaultValue: 'Escribir a soporte' })}
                variant="ghost"
                onPress={support}
                fullWidth
                forceDark
                className="mt-4"
              />
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}
