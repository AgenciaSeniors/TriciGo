import { colors, cubanDark } from '@tricigo/theme';

/**
 * The page a header sits on. Screens that choose their background outside
 * NativeWind pass it to the header so its colors match that background.
 */
export type HeaderScheme = 'light' | 'dark';

/**
 * Title and subtitle colors for a header that was told its page's scheme.
 * The shared Text picks its color with NativeWind's `dark:` classes, and the
 * driver app keeps NativeWind light while its sub-screens paint a dark page
 * from the phone's setting. Without these the title came out near-black on
 * navy (TG-101). Inline colors win over any class.
 */
export const headerInk = {
  light: { title: colors.neutral[950], subtitle: colors.neutral[600] },
  dark: { title: cubanDark.ink.primary, subtitle: cubanDark.ink.secondary },
} as const;

/**
 * Back button on a dark page: the navy surface and cream arrow of the
 * passenger's Safety, Devices, Help and About screens, instead of the light
 * gray that was the brightest thing on every dark sub-screen (TG-101).
 */
export const darkBackButton = {
  face: cubanDark.bg.elev1,
  pressed: cubanDark.bg.elev2,
  icon: cubanDark.ink.primary,
} as const;
