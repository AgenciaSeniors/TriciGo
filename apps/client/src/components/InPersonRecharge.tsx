import { Alert, Linking, Pressable, type StyleProp, type TextStyle } from 'react-native';
import { Text } from '@tricigo/ui/Text';
import { useTranslation } from '@tricigo/i18n';
import { useSupportPhones } from '@tricigo/api';
import { formatSupportPhone, orderSupportPhones, primarySupportPhone, supportWhatsAppUrl } from '@tricigo/utils';
import { useSupportPhone } from '@/hooks/useSupportPhone';

/**
 * Paying a top-up in person goes through support (TG-35): a line that says so and a link that opens
 * their WhatsApp with the request written. It only loads the number when it is on screen. Without
 * WhatsApp or a browser it calls, and without a dialer it shows the number.
 */
export function InPersonRecharge({ message, textStyle, linkStyle }: {
  message: string;
  textStyle: StyleProp<TextStyle>;
  linkStyle: StyleProp<TextStyle>;
}) {
  const { t } = useTranslation('common');
  const { phone: onShift } = useSupportPhone();
  const phone = primarySupportPhone(orderSupportPhones(onShift, useSupportPhones()));
  const write = () => {
    Linking.openURL(supportWhatsAppUrl(phone, message))
      .catch(() => Linking.openURL(`tel:${phone}`))
      .catch(() => Alert.alert(t('wallet.recharge_support_link'), formatSupportPhone(phone)));
  };
  return (
    <>
      <Text variant="caption" style={textStyle}>{t('wallet.recharge_in_person')}</Text>
      <Pressable
        accessibilityRole="link"
        onPress={write}
        hitSlop={{ top: 14, bottom: 14, left: 12, right: 12 }}
        style={{ marginTop: 6, alignSelf: 'flex-start' }}
      >
        <Text variant="caption" style={linkStyle}>{t('wallet.recharge_support_link')}</Text>
      </Pressable>
    </>
  );
}
