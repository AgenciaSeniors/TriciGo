import React, { useEffect, useRef, useState } from 'react';
import { router } from 'expo-router';
import { BottomSheet } from '@tricigo/ui/BottomSheet';
import { Text } from '@tricigo/ui/Text';
import { Input } from '@tricigo/ui/Input';
import { Button } from '@tricigo/ui/Button';
import { useTranslation } from '@tricigo/i18n';
import { isAccountDeletionRefusal } from '@tricigo/api';
import { deleteAccountWithApple } from '@/lib/appleDeletion';
import { forgetBufferedLocations } from '@/services/locationBuffer';
import { useDriverStore } from '@/stores/driver.store';

/** The same word in every language: each text says which one to type. */
const WORD = 'ELIMINAR';

/**
 * The typed confirmation to delete the driver's account, the same on iPhone and
 * Android. It was Alert.prompt, which React Native also has on Android but empty:
 * there the button did nothing (TG-150).
 *
 * The `delete-account` function refuses with a trip in progress, an open case, a
 * debt or a payment in flight (00657); its reason stays here, on screen.
 */
export function DeleteAccountSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { t } = useTranslation('common');
  const [word, setWord] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  // Two taps can arrive before the button is drawn disabled.
  const sent = useRef(false);

  useEffect(() => {
    if (visible) return;
    setWord('');
    setError(null);
  }, [visible]);

  const confirm = async () => {
    if (sent.current || word.trim().toUpperCase() !== WORD) return;
    sent.current = true;
    setDeleting(true);
    setError(null);
    // Read now: the deletion signs out, which clears the store.
    const driverId = useDriverStore.getState().profile?.id;
    try {
      if (!(await deleteAccountWithApple())) return;
      if (driverId) await forgetBufferedLocations(driverId);
      onClose();
      router.replace('/(auth)/login');
    } catch (err) {
      setError(isAccountDeletionRefusal(err) ? err.message : t('profile.delete_account_error'));
    } finally {
      sent.current = false;
      setDeleting(false);
    }
  };

  return (
    <BottomSheet avoidKeyboard visible={visible} onClose={deleting ? undefined : onClose}>
      <Text variant="h4" className="mb-2">{t('profile.delete_account_confirm_title')}</Text>
      <Text variant="bodySmall" color="secondary" className="mb-4">{t('profile.delete_account_confirm_msg')}</Text>
      <Input
        label={t('profile.delete_account_type')}
        accessibilityLabel={t('profile.delete_account_type')}
        placeholder={WORD}
        value={word}
        onChangeText={setWord}
        autoCapitalize="characters"
        autoCorrect={false}
        editable={!deleting}
        error={error ?? undefined}
      />
      <Button
        title={t('profile.delete_account')}
        variant="danger"
        fullWidth
        className="mt-4"
        loading={deleting}
        disabled={word.trim().toUpperCase() !== WORD}
        onPress={() => void confirm()}
      />
      <Button title={t('cancel')} variant="ghost" fullWidth className="mt-2" disabled={deleting} onPress={onClose} />
    </BottomSheet>
  );
}
