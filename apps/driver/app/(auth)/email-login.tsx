// ============================================================
// Entrar con el correo — la segunda puerta cuando el SMS no llega.
//
// El 2026-08-15 la ruta de D7 hacia ETECSA dejó de entregar durante 15 h y los
// conductores no tuvieron NINGUNA forma de entrar: su cuenta cuelga del teléfono
// y el botón de Google les crearía una cuenta nueva en vez de recuperar la suya.
//
// Requiere un correo probado: confirmado antes desde Perfil → Editar perfil (ahí se
// promueve a identidad real vía addBackupEmail) o el de la cuenta de Google o Apple con
// la que entra. Si no lo tiene, esta pantalla responde igual — la Edge Function no
// revela si la cuenta existe.
// ============================================================
import React, { useCallback, useRef, useState } from 'react';
import { View, KeyboardAvoidingView, Platform, ScrollView } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Screen, SCREEN_EDGES_NO_BOTTOM } from '@tricigo/ui/Screen';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@tricigo/ui/Text';
import { Input } from '@tricigo/ui/Input';
import { Button } from '@tricigo/ui/Button';
import { useTranslation } from '@tricigo/i18n';
import { authService } from '@tricigo/api';
import { markLoginStarted } from '@/lib/authLink';
import { isValidEmail } from '@tricigo/utils';
import { colors, midnightEmber } from '@tricigo/theme';

export default function EmailLoginScreen() {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation('common');
  const { t: td } = useTranslation('driver');
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [submittedEmail, setSubmittedEmail] = useState<string | null>(null);
  const pending = useRef<symbol | null>(null);

  // Leaving this screen abandons its request: a late reply shows nothing here.
  useFocusEffect(useCallback(() => {
    setLoading(false);
    return () => { pending.current = null; };
  }, []));

  const handleSend = async () => {
    if (pending.current) return;
    setError('');
    const value = email.trim();
    if (!isValidEmail(value)) {
      setError(t('auth.email_invalid', { defaultValue: 'Escribe un correo válido' }));
      return;
    }

    const request = Symbol();
    pending.current = request;
    setLoading(true);
    try {
      // The link that comes back opens without asking only if it is for this email. Marked on the tap, as
      // Google and Apple do: the link may open before this reply, or after the driver left this screen,
      // and a late reply never replaces the marker of a newer login.
      await markLoginStarted('email_link', { expectedEmail: value });
      await authService.sendEmailLoginLink(value, 'driver');
      // Se muestra el mismo acuse exista o no la cuenta: la EF no distingue, y
      // que la pantalla lo hiciera reintroduciría el oráculo de enumeración.
      if (pending.current === request) setSubmittedEmail(value);
    } catch (err) {
      if (pending.current !== request) return;
      const code = (err as { code?: string })?.code;
      setError(
        code === 'rate_limited'
          ? t('auth.email_link_rate_limited', {
              defaultValue: 'Se pidieron varios enlaces seguidos. Espera una hora e intenta de nuevo.',
            })
          : t('errors.generic'),
      );
    } finally {
      if (pending.current === request) {
        pending.current = null;
        setLoading(false);
      }
    }
  };

  return (
    <Screen bg="dark" statusBarStyle="light-content" padded edges={SCREEN_EDGES_NO_BOTTOM}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1 }}
      >
        <ScrollView contentContainerStyle={{ flexGrow: 1, paddingBottom: insets.bottom }} keyboardShouldPersistTaps="handled">
          <View className="pt-4 pb-6">
            <Button
              title={t('back')}
              variant="ghost"
              forceDark
              onPress={() => router.back()}
              accessibilityLabel={t('back')}
            />
          </View>

          {submittedEmail !== null ? (
            <View className="flex-1 items-center justify-center px-2">
              <Ionicons name="mail-open-outline" size={56} color={colors.brand.orange} />
              <Text variant="h3" color="inverse" className="mt-4 mb-2 text-center">
                {t('auth.email_link_sent_title', { defaultValue: 'Revisa tu correo' })}
              </Text>
              <Text
                variant="bodySmall"
                className="text-center"
                style={{ color: midnightEmber.map.text.secondary }}
              >
                {t('auth.email_link_sent_body', {
                  email: submittedEmail,
                  defaultValue:
                    'Si {{email}} está confirmado en tu cuenta, te llega un enlace para entrar en unos minutos. Vence en 1 hora y sirve una sola vez. Si no llega, revisa el correo no deseado.',
                })}
              </Text>
            </View>
          ) : (
            <View className="flex-1">
              <Text variant="h3" color="inverse" className="mb-1">
                {t('auth.email_login_title', { defaultValue: 'Entrar con tu correo' })}
              </Text>
              <Text
                variant="bodySmall"
                className="mb-6"
                style={{ color: midnightEmber.map.text.secondary }}
              >
                {t('auth.email_login_description', {
                  defaultValue:
                    'Te mandamos un enlace para entrar sin esperar el código por SMS. Funciona con el correo que confirmaste en tu perfil o con el de tu cuenta de Google o Apple, si entras con ella.',
                })}
              </Text>

              <Input
                placeholder={td('auth.email_placeholder', { defaultValue: 'tucorreo@ejemplo.com' })}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                value={email}
                onChangeText={setEmail}
                variant="dark"
                autoFocus
                accessibilityLabel={t('auth.email_input_label', { defaultValue: 'Correo electrónico' })}
              />

              {error ? (
                <Text variant="bodySmall" color="error" style={{ color: colors.error.onDark }} className="mt-2">
                  {error}
                </Text>
              ) : null}

              <Button
                title={t('auth.send_email_link', { defaultValue: 'Enviarme el enlace' })}
                onPress={handleSend}
                loading={loading}
                disabled={!email.trim() || loading}
                forceDark
                fullWidth
                size="lg"
                className="mt-4"
              />
            </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}
