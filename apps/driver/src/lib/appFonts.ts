import { useFonts } from 'expo-font';
// One file per weight: the package root requires every weight of the family,
// and each of those would ship in the bundle (all 18 of Inter: 6 MB).
import { Inter_400Regular } from '@expo-google-fonts/inter/400Regular';
import { Inter_500Medium } from '@expo-google-fonts/inter/500Medium';
import { Inter_600SemiBold } from '@expo-google-fonts/inter/600SemiBold';
import { Inter_700Bold } from '@expo-google-fonts/inter/700Bold';
import { Inter_800ExtraBold } from '@expo-google-fonts/inter/800ExtraBold';
import { BricolageGrotesque_500Medium } from '@expo-google-fonts/bricolage-grotesque/500Medium';
import { BricolageGrotesque_600SemiBold } from '@expo-google-fonts/bricolage-grotesque/600SemiBold';
import { BricolageGrotesque_700Bold } from '@expo-google-fonts/bricolage-grotesque/700Bold';
import { InstrumentSerif_400Regular } from '@expo-google-fonts/instrument-serif/400Regular';
import { InstrumentSerif_400Regular_Italic } from '@expo-google-fonts/instrument-serif/400Regular_Italic';
import { JetBrainsMono_400Regular } from '@expo-google-fonts/jetbrains-mono/400Regular';
import { JetBrainsMono_500Medium } from '@expo-google-fonts/jetbrains-mono/500Medium';
import { JetBrainsMono_600SemiBold } from '@expo-google-fonts/jetbrains-mono/600SemiBold';
import { Sentry } from '@/lib/sentry';
import { useFontGate, type FontGateHandlers } from '@/hooks/useFontGate';
import { reportFontsSettledLate, reportFontsTimedOut } from '@/lib/fontLoadReport';

/**
 * The fonts the driver app loads at start. Inter is the driver's text font.
 * The rest are the ones the shared components (@tricigo/ui, @tricigo/theme)
 * ask for by name, the same the rider loads: Bricolage Grotesque for display
 * numbers (StopMarker, BalanceHeroCard), Instrument Serif for the italic
 * accent (DisplayHeading) and JetBrains Mono for data and labels. A name that
 * is not loaded falls back to the system font without any error.
 * The rider's Montserrat is left out: the driver's text font is Inter.
 */
export const APP_FONTS = {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  Inter_800ExtraBold,
  BricolageGrotesque_500Medium,
  BricolageGrotesque_600SemiBold,
  BricolageGrotesque_700Bold,
  InstrumentSerif_400Regular,
  InstrumentSerif_400Regular_Italic,
  JetBrainsMono_400Regular,
  JetBrainsMono_500Medium,
  JetBrainsMono_600SemiBold,
};

// A failed font goes to Sentry as an error; a slow load, as a warning with its
// load time (fontLoadReport.ts: once per start, once per phone per day).
const FONT_GATE_HANDLERS: FontGateHandlers = {
  onError: (error) => Sentry.captureException(error),
  onTimeout: reportFontsTimedOut,
  onLateSettle: reportFontsSettledLate,
};

/** True once the fonts loaded, one failed, or they took too long (see useFontGate). */
export function useAppFonts(): boolean {
  const [loaded, error] = useFonts(APP_FONTS);
  return useFontGate(loaded, error, FONT_GATE_HANDLERS);
}
