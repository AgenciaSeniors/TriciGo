import React, { useState } from 'react';
import { Linking, View } from 'react-native';
import Toast from 'react-native-toast-message';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { useTranslation } from '@tricigo/i18n';
import { getOnlineStatus, rideAssistService, useSupportPhones } from '@tricigo/api';
import {
  formatPhoneForDisplay,
  rideShortCode,
  searchHelpAvailable,
  supportHelpPhone,
  supportHelpWhatsAppText,
  waMeLink,
  type SupportHelpRide,
} from '@tricigo/utils';
import { useSupportPhone } from '@/hooks/useSupportPhone';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';

interface SupportHelpButtonProps {
  /** The searching ride: its id and the pickup and destination written on WhatsApp. */
  ride: SupportHelpRide;
  /** Seconds the searching screen has been up (SearchingView's counter). */
  elapsedSeconds: number;
  /** Drivers with the offer open on screen (presence): none, or the button hides (TG-107). */
  reviewingDriverCount?: number;
}

/**
 * "¿No aparece conductor? Pide ayuda" (00628), from 45 s of searching. Alerts support once
 * (request_ride_help) and opens WhatsApp with the ride code, the pickup and the destination;
 * the search keeps running.
 * The alert is awaited for at most 4 s so it leaves before WhatsApp takes the screen (the app
 * can be suspended then); WhatsApp opens either way, also when 00628 is not applied. It opens to
 * the number the server answered with (the ride's owner on shift, 00683), else the operator
 * useSupportPhone knows, else the first number set in platform_config (00682): never none.
 */
export function SupportHelpButton({ ride, elapsedSeconds, reviewingDriverCount = 0 }: SupportHelpButtonProps) {
  const rideId = ride.id;
  const { t } = useTranslation('rider');
  const online = useOnlineStatus();
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const { phone: contactPhone } = useSupportPhone();
  const configPhones = useSupportPhones();

  if (!online || !searchHelpAvailable(elapsedSeconds, reviewingDriverCount)) return null;
  const code = rideShortCode(rideId);

  const onPress = async () => {
    if (!getOnlineStatus()) return;
    setSending(true);
    const res = await Promise.race([
      rideAssistService.requestHelp(rideId),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 4_000)),
    ]);
    setSending(false);
    if (!getOnlineStatus()) return;
    setSent(true);
    const supportPhone = supportHelpPhone(res?.supportPhone, contactPhone, configPhones);
    const text = supportHelpWhatsAppText((line, vars) => t(`home.support_help_whatsapp_${line}`, vars), ride);
    const url = waMeLink(supportPhone, text);
    try {
      if (!url) throw new Error('no WhatsApp link');
      await Linking.openURL(url);
    } catch {
      Toast.show({
        type: 'info',
        text1: t('home.support_help_no_whatsapp', { code, phone: formatPhoneForDisplay(supportPhone) }),
        visibilityTime: 8000,
      });
    }
  };

  // Sits in SearchingView's fixed action area, above "Cancelar viaje" and as
  // wide as it (TG-70), so it never scrolls out of reach.
  return (
    <View className="w-full mb-3">
      <Button
        title={sent ? t('home.support_help_again') : t('home.support_help_cta')}
        variant="primary"
        size="md"
        fullWidth
        onPress={() => void onPress()}
        loading={sending}
      />
      {!sent && (
        <Text variant="caption" color="tertiary" className="mt-2 text-center">
          {t('home.support_help_hint')}
        </Text>
      )}
    </View>
  );
}
