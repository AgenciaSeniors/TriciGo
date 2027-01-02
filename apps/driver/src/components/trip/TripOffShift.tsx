import { StyleSheet, View } from 'react-native';
import { PlainText as Text } from '@tricigo/ui/PlainText';
import { useTranslation } from '@tricigo/i18n';
import { midnightEmber } from '@tricigo/theme';
import { useDriverStore } from '@/stores/driver.store';

/**
 * «Fuera de línea» at the top of a trip sheet, for a driver suspended with a passenger on board or a
 * trip recovered with the shift over. The header shows only a grey dot off shift (TG-389), and it is
 * the one that announces the change: this is not a live region.
 */
export function TripOffShift() {
  const { t } = useTranslation('driver');
  const isOnline = useDriverStore((s) => s.isOnline);
  if (isOnline) return null;
  return (
    <View style={styles.pill}>
      <View style={styles.dot} />
      <Text style={styles.text}>{t('home.offline')}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 8,
    marginBottom: 12,
    paddingVertical: 5,
    paddingHorizontal: 12,
    borderRadius: midnightEmber.radius.pill,
    backgroundColor: midnightEmber.map.bg.elevated,
    borderWidth: 1,
    borderColor: midnightEmber.map.line.strong,
  },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: midnightEmber.map.text.tertiary },
  text: { fontSize: 12, fontWeight: '700', letterSpacing: 0.5, textTransform: 'uppercase', color: midnightEmber.map.text.secondary },
});
