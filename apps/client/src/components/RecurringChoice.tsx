import { Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '@tricigo/ui/Text';
import { colors } from '@tricigo/theme';
import { useTokens } from '@/hooks/useTokens';
import { useThemeStore } from '@/stores/theme.store';

interface RecurringChoiceProps {
  icon: string;
  label: string;
  chosen: boolean;
  onPress: () => void;
}

/**
 * The vehicle or the payment of a recurring ride. The colours are inline: as classes, the
 * chosen one was white on white in the dark theme (Text's own dark colour won).
 */
export function RecurringChoice({ icon, label, chosen, onPress }: RecurringChoiceProps) {
  const tokens = useTokens();
  const dark = useThemeStore((state) => state.resolvedScheme) === 'dark';
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      aria-checked={chosen}
      style={{
        flex: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
        paddingHorizontal: 4, paddingVertical: 8, borderRadius: 12, borderWidth: 2,
        borderColor: chosen ? colors.brand.orange : tokens.line,
        backgroundColor: chosen ? (dark ? tokens.accent.orangeGlow : '#FFF5F0') : tokens.bg.elev2,
      }}
    >
      <Ionicons name={icon as keyof typeof Ionicons.glyphMap} size={18} color={chosen ? colors.brand.orange : tokens.ink.secondary} />
      <Text variant="caption" style={{ flexShrink: 1, fontWeight: chosen ? '700' : '500', color: chosen ? tokens.ink.primary : tokens.ink.secondary }}>
        {label}
      </Text>
    </Pressable>
  );
}
