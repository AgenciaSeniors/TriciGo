import React, { useEffect, useRef, useState } from 'react';
import { Modal, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '@tricigo/ui/Text';
import { Input } from '@tricigo/ui/Input';
import { Button } from '@tricigo/ui/Button';
import { useTranslation } from '@tricigo/i18n';
import { midnightEmber } from '@tricigo/theme';
import { emailCodeErrorKey, isValidOTP } from '@tricigo/utils';

interface EmailCodeSheetProps {
  visible: boolean;
  /** The address being confirmed. */
  email: string;
  /** A code was just sent for this address: do not send another one on open. */
  alreadySent?: boolean;
  /** Sends a code; throws an Error with `code` (authService.sendEmailCode). */
  onSend: () => Promise<unknown>;
  /** Confirms with the code; throws an Error with `code` and maybe `attemptsLeft`. */
  onVerify: (code: string) => Promise<unknown>;
  /** `confirmed` is true when the address was confirmed. */
  onClose: (confirmed: boolean) => void;
}

/**
 * "Confirma tu correo" with a code (00699). The code goes to the address and is
 * typed here, with the session open, so the owner of a mistyped address cannot
 * confirm it (confirm-email's link could be opened by anyone who got the mail).
 * Opening the sheet sends a code unless one was just sent; a code sent less than a
 * minute ago (cooldown) counts as sent.
 */
export function EmailCodeSheet({ visible, email, alreadySent = false, onSend, onVerify, onClose }: EmailCodeSheetProps) {
  const { t } = useTranslation('driver');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [resendIn, setResendIn] = useState(0);
  const sentOnOpen = useRef(false);

  const describe = (err: unknown) => {
    const e = err as { code?: string; attemptsLeft?: number } | null;
    if (e?.code === 'wrong_code' && typeof e.attemptsLeft === 'number') {
      return t('email_code.error_wrong_left', {
        count: e.attemptsLeft,
        defaultValue: 'Ese código no es. Te quedan {{count}} intentos.',
      });
    }
    return t(emailCodeErrorKey(e?.code), { defaultValue: 'No se pudo. Intenta de nuevo.' });
  };

  const send = async () => {
    setError('');
    setSending(true);
    try {
      await onSend();
      setResendIn(60);
    } catch (err) {
      const c = (err as { code?: string } | null)?.code;
      // A code went out less than a minute ago: it is still good, just type it.
      if (c === 'cooldown') setResendIn(60);
      else setError(describe(err));
    } finally {
      setSending(false);
    }
  };

  useEffect(() => {
    if (!visible) {
      sentOnOpen.current = false;
      setCode('');
      setError('');
      return;
    }
    if (sentOnOpen.current) return;
    sentOnOpen.current = true;
    if (alreadySent) setResendIn(60);
    else void send();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per opening
  }, [visible]);

  useEffect(() => {
    if (resendIn <= 0) return;
    const id = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(id);
  }, [resendIn]);

  const confirm = async () => {
    setError('');
    if (!isValidOTP(code)) {
      setError(t('email_code.error_format', { defaultValue: 'El código tiene 6 números.' }));
      return;
    }
    setBusy(true);
    try {
      await onVerify(code);
      onClose(true);
    } catch (err) {
      setError(describe(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={() => onClose(false)}>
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
              <Ionicons name="mail-outline" size={20} color={midnightEmber.accent[500]} />
            </View>
            <Text variant="h3" color="inverse" style={{ flex: 1 }}>
              {t('email_code.title', { defaultValue: 'Confirma tu correo' })}
            </Text>
          </View>
          <Text variant="body" style={{ color: midnightEmber.map.text.secondary, marginBottom: 16 }}>
            {t('email_code.body', {
              email,
              defaultValue: 'Te mandamos un código a {{email}}. Escríbelo aquí. Vence en 10 minutos; revisa también la carpeta de spam.',
            })}
          </Text>
          <Input
            placeholder="123456"
            keyboardType="number-pad"
            maxLength={6}
            value={code}
            onChangeText={(v) => { setCode(v.replace(/\D/g, '')); if (error) setError(''); }}
            variant="dark"
            autoFocus
            accessibilityLabel={t('email_code.input_label', { defaultValue: 'Código del correo' })}
          />
          {error ? (
            <Text variant="bodySmall" color="error" className="mt-2">
              {error}
            </Text>
          ) : null}
          <Button
            title={t('email_code.submit', { defaultValue: 'Confirmar' })}
            onPress={confirm}
            loading={busy}
            disabled={busy || sending || code.length !== 6}
            fullWidth
            size="lg"
            forceDark
            className="mt-4"
          />
          <Button
            title={resendIn > 0
              ? t('email_code.resend_in', { count: resendIn, defaultValue: 'Mandar otro código en {{count}} s' })
              : t('email_code.resend', { defaultValue: 'Mandar otro código' })}
            variant="ghost"
            onPress={send}
            loading={sending}
            disabled={busy || sending || resendIn > 0}
            fullWidth
            forceDark
            className="mt-1"
          />
          <Button
            title={t('email_code.later', { defaultValue: 'Ahora no' })}
            variant="ghost"
            onPress={() => onClose(false)}
            disabled={busy}
            fullWidth
            forceDark
          />
        </View>
      </View>
    </Modal>
  );
}
