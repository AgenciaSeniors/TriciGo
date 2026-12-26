// ============================================================
// TriciGo — Spacing & Layout System
// 4px base grid
// ============================================================

export const spacing = {
  0: 0,
  0.5: 2,
  1: 4,
  1.5: 6,
  2: 8,
  2.5: 10,
  3: 12,
  4: 16,
  5: 20,
  6: 24,
  7: 28,
  8: 32,
  9: 36,
  10: 40,
  12: 48,
  14: 56,
  16: 64,
  20: 80,
  24: 96,
} as const;

export const borderRadius = {
  none: 0,
  sm: 4,
  md: 8,
  lg: 12,
  xl: 16,
  '2xl': 24,
  full: 9999,
} as const;

export const shadows = {
  sm: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
    elevation: 1,
  },
  md: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 3,
  },
  lg: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 8,
    elevation: 6,
  },
  xl: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.2,
    shadowRadius: 16,
    elevation: 10,
  },
} as const;

/**
 * Screen layout (TG-104). The side margin of every screen of both apps is the
 * rider home's 20 pt: `<Screen padded>` uses it, and a screen that lays out its
 * own container uses it instead of a number of its own.
 */
export const SCREEN_GUTTER = 20;

/**
 * Space between the safe area's top and the shared header's line (TG-104 R1-03),
 * so a screen title sits at the same height on every screen. 14 pt is what `pt-4`
 * gives on the phone (NativeWind's rem is 14 pt), the top space most screens with
 * the shared header already had. A screen sets it inline, never on top of a second
 * safe-area inset.
 */
export const SCREEN_HEADER_TOP = 14;

export const layout = {
  screenGutter: SCREEN_GUTTER,
  screenHeaderTop: SCREEN_HEADER_TOP,
} as const;
