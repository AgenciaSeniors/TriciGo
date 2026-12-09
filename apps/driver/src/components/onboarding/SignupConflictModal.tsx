import React, { useState } from 'react';
import { Modal, View } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { useTranslation } from '@tricigo/i18n';
import { midnightEmber } from '@tricigo/theme';
import type { SignupConflicts } from '@tricigo/types';
import { useLogout } from '@/hooks/useLogout';
import { useOpenSupportWhatsApp } from '@/hooks/useOpenSupportWhatsApp';
import { setLoginPrefill } from '@/lib/loginPrefill';

export interface SignupConflict {
  kind: 'phone_taken' | 'identity_taken';
  /** The number typed in the form, E.164. */
  phone: string;
  /** The carnet typed in the form. */
  identity: string;
  info: SignupConflicts;
}

interface SignupConflictModalProps {
  conflict: SignupConflict | null;
  onClose: () => void;
}

/**
 * What onboarding shows when the number or the carnet typed in "Datos personales"
 * already belongs to another account (00706). Shown BEFORE the SMS that verifies the
 * number, so a second account never costs one.
 *  - phone_taken: signing in with that number lands in the account the person
 *    already has, so the button signs out and opens the login with it filled in.
 *  - identity_taken: the person already has a driver account under another number
 *    (or Google). With a confirmed e-mail it can be recovered here; otherwise support.
 */
export function SignupConflictModal({ conflict, onClose }: SignupConflictModalProps) {
  const { t } = useTranslation('driver');
  const logout = useLogout();
  const [busy, setBusy] = useState(false);
  const support = useOpenSupportWhatsApp();

  if (!conflict) return null;
  const { kind, phone, identity, info } = conflict;

  const loginWithThatNumber = async () => {
    setBusy(true);
    try {
      setLoginPrefill(phone);
      await logout();
      router.replace({ pathname: '/(auth)/login', params: { phone } });
    } finally {
      setBusy(false);
    }
  };

  const recover = () => {
    onClose();
    router.push({ pathname: '/onboarding/recover-account', params: { identity, email: info.emailMasked ?? '' } });
  };

  const title = kind === 'phone_taken'
    ? t('signup_conflict.phone_title', { defaultValue: 'Ese número ya tiene una cuenta' })
    : t('signup_conflict.identity_title', { defaultValue: 'Ya tienes una cuenta de conductor' });
  const body = kind === 'phone_taken'
    ? t('signup_conflict.phone_body', {
        defaultValue: 'Entra con ese número y vas a llegar a tu cuenta de siempre, con tu saldo y tus viajes.',
      })
    : info.phoneSuffix
      ? t('signup_conflict.identity_body_phone', {
          suffix: info.phoneSuffix,
          defaultValue: 'Tu carnet ya está en una cuenta registrada con el número terminado en ••{{suffix}}.',
        })
      : t('signup_conflict.identity_body_other', {
          defaultValue: 'Tu carnet ya está en una cuenta que se creó con Google o con un correo.',
        });

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', paddingHorizontal: 24 }}>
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
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 12 }}>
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
              <Ionicons name="person-circle-outline" size={22} color={midnightEmber.accent[500]} />
            </View>
            <Text variant="h3" color="inverse" style={{ flex: 1 }}>
              {title}
            </Text>
          </View>
          <Text variant="body" style={{ color: midnightEmber.map.text.secondary, marginBottom: 20 }}>
            {body}
          </Text>

          {kind === 'phone_taken' ? (
            <>
              <Button
                title={t('signup_conflict.phone_login', { defaultValue: 'Entrar con ese número' })}
                onPress={loginWithThatNumber}
                loading={busy}
                disabled={busy}
                fullWidth
                size="lg"
                forceDark
              />
              <Button
                title={t('signup_conflict.change_number', { defaultValue: 'Escribir otro número' })}
                variant="ghost"
                onPress={onClose}
                disabled={busy}
                fullWidth
                forceDark
                className="mt-1"
              />
            </>
          ) : (
            <>
              {info.recoverable && (
                <Button
                  title={t('signup_conflict.recover', { defaultValue: 'Recuperar mi cuenta' })}
                  onPress={recover}
                  fullWidth
                  size="lg"
                  forceDark
                />
              )}
              {!info.recoverable && (
                <Text variant="bodySmall" style={{ color: midnightEmber.map.text.secondary, marginBottom: 12 }}>
                  {t('signup_conflict.support_hint', {
                    defaultValue: 'Escríbenos por WhatsApp y pasamos tu cuenta a tu número nuevo.',
                  })}
                </Text>
              )}
              <Button
                title={t('signup_conflict.support', { defaultValue: 'Escribir a soporte' })}
                variant={info.recoverable ? 'ghost' : 'primary'}
                onPress={support}
                fullWidth
                forceDark
                className={info.recoverable ? 'mt-1' : undefined}
              />
              <Button
                title={t('signup_conflict.back', { defaultValue: 'Volver' })}
                variant="ghost"
                onPress={onClose}
                fullWidth
                forceDark
              />
            </>
          )}
        </View>
      </View>
    </Modal>
  );
}
