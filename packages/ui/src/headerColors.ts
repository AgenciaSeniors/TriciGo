import { cubanDark } from '@tricigo/theme';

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
