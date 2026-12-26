// The colours of what floats over the booking map: the addresses, the button that closes, the one
// that swaps the ends and "Centrar en mi ubicación". The first three were white in the dark theme too.
import { colors, cubanDark } from '@tricigo/theme';
import { useThemeStore } from '@/stores/theme.store';

interface OverMapColors {
  surface: { backgroundColor: string; borderWidth: number; borderColor: string };
  ink: string;
  secondary: string;
  /** An address that is not there yet, and the icons that only decorate. */
  quiet: string;
  /** What can be tapped inside the card. The orange of the brand is 3.3:1 on white. */
  link: string;
  divider: string;
  /** Under a finger, or where the pickup is missing. */
  tint: string;
}

const LIGHT: OverMapColors = {
  surface: { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: 'rgba(0,0,0,0.08)' },
  ink: colors.neutral[900],
  secondary: colors.neutral[700],
  quiet: colors.neutral[500],
  link: colors.primary[700],
  divider: colors.neutral[100],
  tint: '#FFF5F0',
};

const DARK: OverMapColors = {
  surface: { backgroundColor: cubanDark.bg.elev1, borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)' },
  ink: cubanDark.ink.primary,
  secondary: cubanDark.ink.secondary,
  quiet: cubanDark.ink.secondary,
  link: colors.primary[400],
  divider: cubanDark.border,
  tint: cubanDark.accent.orangeGlow,
};

export function useOverMap(): OverMapColors {
  return useThemeStore((s) => s.resolvedScheme) === 'dark' ? DARK : LIGHT;
}
