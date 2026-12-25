import { Pressable, useWindowDimensions, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from '@tricigo/i18n';
import { colors } from '@tricigo/theme';
import type { CorporateAccount } from '@tricigo/types';
import { Text } from '@tricigo/ui/Text';
import { formatCUP } from '@tricigo/utils';
import { useTokens } from '@/hooks/useTokens';
import { budgetLeft } from '@/lib/corporatePayer';
import { useRideStore } from '@/stores/ride.store';
import { useThemeStore } from '@/stores/theme.store';

/**
 * Who pays the ride: the rider, or a company they work for (TG-486). Only for who works for one. The
 * company chosen is always listed, also when the list came without it: the sheet never charges a
 * company that is not on screen.
 */
export function PayerChoice({ accounts }: { accounts: readonly CorporateAccount[] }) {
  const { t } = useTranslation('rider');
  const tokens = useTokens();
  const isDark = useThemeStore((s) => s.resolvedScheme === 'dark');
  const payer = useRideStore((s) => s.draft.corporateAccount);
  const setPayer = useRideStore((s) => s.setCorporateAccount);
  // With large letters each one has the whole row: half of it breaks a name into pieces.
  const { fontScale } = useWindowDimensions();
  const missing = payer && !accounts.some((a) => a.id === payer.id) ? payer : null;
  if (accounts.length === 0 && !missing) return null;

  const chosenColor = isDark ? tokens.accent.orange : colors.link.onLight;
  // The same option as "¿Para quién es el viaje?", of this same sheet: the dot tells the chosen one
  // without color, and the border takes its extra width from the padding.
  const option = (key: string, name: string, detail: string | null, chosen: boolean, onPress: () => void) => (
    <Pressable
      key={key}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={name}
      accessibilityHint={detail ?? undefined}
      accessibilityState={{ selected: chosen }}
      style={{
        flexGrow: 1, flexBasis: fontScale >= 1.5 ? '100%' : 140, minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 10,
        borderWidth: chosen ? 2 : 1, padding: chosen ? 9 : 10, borderColor: chosen ? chosenColor : isDark ? tokens.line : colors.neutral[200],
        backgroundColor: isDark ? tokens.bg.elev2 : tokens.bg.elev1,
      }}
    >
      <Ionicons name={chosen ? 'radio-button-on' : 'radio-button-off'} size={18} color={chosen ? chosenColor : tokens.ink.subtle} />
      <View style={{ flex: 1 }}>
        <Text variant="caption" style={{ fontWeight: chosen ? '700' : '500', color: chosen ? chosenColor : tokens.ink.primary }}>{name}</Text>
        {detail && <Text variant="caption" style={{ color: tokens.ink.secondary }}>{detail}</Text>}
      </View>
    </Pressable>
  );

  return (
    <View style={{ marginBottom: 8 }}>
      <Text variant="caption" color="secondary" style={{ marginBottom: 8, fontWeight: '600' }}>{t('corporate.riding_as_label')}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {option('rider', t('corporate.personal'), null, !payer, () => setPayer(null))}
        {accounts.map((company) => {
          const left = budgetLeft(company);
          return option(
            company.id, company.name, left === null ? null : t('corporate.budget_left', { amount: formatCUP(left) }),
            payer?.id === company.id, () => setPayer({ id: company.id, name: company.name }),
          );
        })}
        {missing && option(missing.id, missing.name, null, true, () => undefined)}
      </View>
    </View>
  );
}
