'use client';

import { useSupportPhones } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { rideShortCode, supportHelpPhone, waMeLink } from '@tricigo/utils';
import { useSupportPhone } from '@/lib/useSupportPhone';

/**
 * WhatsApp to support with the ride's code typed in: the way out of a form the
 * web does not offer (TG-131). The operator on shift, else the configured
 * number. Null without a ride id.
 */
export function useRideHelpUrl(rideId: string | undefined): string | null {
  const { t } = useTranslation('rider');
  const { phone } = useSupportPhone();
  const configPhones = useSupportPhones();
  if (!rideId) return null;
  return waMeLink(supportHelpPhone(null, phone, configPhones), t('dispute.whatsapp_text', { code: rideShortCode(rideId) }));
}
