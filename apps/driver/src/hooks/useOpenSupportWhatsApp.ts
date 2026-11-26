import { useCallback } from 'react';
import { Linking } from 'react-native';
import { useSupportPhones } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';
import { orderSupportPhones, primarySupportPhone, supportWhatsAppUrl } from '@tricigo/utils';
import { useSupportPhone } from './useSupportPhone';

/**
 * Opens support's WhatsApp with a message about recovering an account (00706): the
 * operator on shift when the server names one (00683), else the first configured number
 * (00682), like the pending screen. Falls back to a phone call when WhatsApp is missing.
 */
export function useOpenSupportWhatsApp(): () => void {
  const { t } = useTranslation('driver');
  const { phone: contactPhone } = useSupportPhone();
  const configPhones = useSupportPhones();
  const supportPhone = primarySupportPhone(orderSupportPhones(contactPhone, configPhones));

  return useCallback(() => {
    const msg = t('signup_conflict.support_prefill', {
      defaultValue: 'Hola, ya tengo una cuenta de conductor en TriciGo y no puedo entrar. Necesito recuperarla.',
    });
    Linking.openURL(supportWhatsAppUrl(supportPhone, msg))
      .catch(() => Linking.openURL(`tel:${supportPhone}`).catch(() => {}));
  }, [t, supportPhone]);
}
