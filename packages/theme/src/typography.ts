// ============================================================
// TriciGo — Typography System of the two phone apps
//
// Which face a person sees (docs/design-system-v2.md, "Type"):
// - Body text has no family: `<Text>` of @tricigo/ui sets none, so it is the
//   phone's own font, Roboto on Android and San Francisco on iPhone.
// - Titles, figures and labels use the families below, which both apps load.
// - The driver also loads Inter and the rider Montserrat. A style gets them by
//   the exact name of the file ('Inter_700Bold'). The name of the family alone
//   ('Inter') works on iPhone only: Android shows Roboto.
// A name the app does not load shows the phone's font, with no error:
// apps/client/src/__tests__/appFonts.test.ts looks for those.
//
// The `font-*` classes of tailwind-preset.js are CSS families, for the panel.
// ============================================================

/** The faces both apps load, by the exact name they are registered with. */
export const fontFamily = {
  mono: 'JetBrainsMono_400Regular',
  monoSemibold: 'JetBrainsMono_600SemiBold',
  /** Bricolage Grotesque — display headings, geometric with character. */
  display: 'BricolageGrotesque_700Bold',
  displayMedium: 'BricolageGrotesque_500Medium',
  displaySemibold: 'BricolageGrotesque_600SemiBold',
  /** Instrument Serif — emotional accent phrases (italic). */
  accent: 'InstrumentSerif_400Regular',
  accentItalic: 'InstrumentSerif_400Regular_Italic',
} as const;

export const fontWeight = {
  regular: '400',
  medium: '500',
  semibold: '600',
  bold: '700',
  extrabold: '800',
} as const;

export const fontSize = {
  xs: 12,
  sm: 14,
  base: 16,
  lg: 18,
  xl: 20,
  '2xl': 24,
  '3xl': 30,
  '4xl': 36,
  '5xl': 48,
} as const;

/**
 * Line-height multipliers — for reference / web CSS only.
 * In React Native, `lineHeight` is an absolute pixel value, not a multiplier
 * (unlike CSS web). textVariants below use precomputed absolute values
 * (fontSize × multiplier, rounded). Keep these constants for documentation.
 */
export const lineHeight = {
  tight: 1.2,
  normal: 1.5,
  relaxed: 1.75,
} as const;

export const textVariants = {
  display: {
    fontSize: fontSize['5xl'],
    fontWeight: fontWeight.extrabold,
    lineHeight: 53, // 48 × 1.1
  },
  h1: {
    fontSize: fontSize['3xl'],
    fontWeight: fontWeight.bold,
    lineHeight: 36, // 30 × 1.2
  },
  h2: {
    fontSize: fontSize['2xl'],
    fontWeight: fontWeight.bold,
    lineHeight: 29, // 24 × 1.2
  },
  h3: {
    fontSize: fontSize.xl,
    fontWeight: fontWeight.semibold,
    lineHeight: 24, // 20 × 1.2
  },
  h4: {
    fontSize: fontSize.xl,
    fontWeight: fontWeight.semibold,
    lineHeight: 24, // 20 × 1.2
  },
  body: {
    fontSize: fontSize.base,
    fontWeight: fontWeight.regular,
    lineHeight: 24, // 16 × 1.5
  },
  bodySmall: {
    fontSize: fontSize.sm,
    fontWeight: fontWeight.regular,
    lineHeight: 21, // 14 × 1.5
  },
  caption: {
    fontSize: fontSize.xs,
    fontWeight: fontWeight.medium,
    lineHeight: 18, // 12 × 1.5
  },
  button: {
    fontSize: fontSize.base,
    fontWeight: fontWeight.bold,
    lineHeight: 19, // 16 × 1.2
  },
  buttonSmall: {
    fontSize: fontSize.sm,
    fontWeight: fontWeight.semibold,
    lineHeight: 17, // 14 × 1.2
  },
  label: {
    fontSize: fontSize.sm,
    fontWeight: fontWeight.medium,
    lineHeight: 17, // 14 × 1.2
  },
  /** Large stat numbers (earnings totals, hero metrics) */
  stat: {
    fontSize: fontSize['3xl'],
    fontWeight: fontWeight.extrabold,
    lineHeight: 36, // 30 × 1.2
  },
  /** Medium metric values (dashboard cards) */
  metric: {
    fontSize: fontSize['2xl'],
    fontWeight: fontWeight.bold,
    lineHeight: 29, // 24 × 1.2
  },
  /** Small badge/pill text */
  badge: {
    fontSize: 11 as const,
    fontWeight: fontWeight.semibold,
    lineHeight: 13, // 11 × 1.2
  },

  // ============================================================
  // Cuban Modern variants — see docs/DESIGN_CLIENT_HOME.md §3
  // Used by the redesigned passenger home / wallet / rides / profile.
  // ============================================================

  /** Display XL — hero numbers, balance amounts. Bricolage 42pt, tight tracking. */
  displayXl: {
    fontFamily: fontFamily.display,
    fontSize: 42,
    fontWeight: fontWeight.bold,
    lineHeight: 44, // 42 × 1.05
    letterSpacing: -0.5,
  },
  /** Display L — section headings (e.g., "Tu saldo"). Bricolage 28pt. */
  displayLg: {
    fontFamily: fontFamily.displaySemibold,
    fontSize: 28,
    fontWeight: fontWeight.semibold,
    lineHeight: 32, // 28 × 1.15
    letterSpacing: -0.25,
  },
  /** Display M — sub-headings. Bricolage 20pt. */
  displayMd: {
    fontFamily: fontFamily.displaySemibold,
    fontSize: 20,
    fontWeight: fontWeight.semibold,
    lineHeight: 24, // 20 × 1.2
    letterSpacing: -0.15,
  },
  /** Accent — Instrument Serif italic for emotional anchor ("¿A dónde vamos?"). */
  accentItalic: {
    fontFamily: fontFamily.accentItalic,
    fontSize: 28,
    fontWeight: fontWeight.regular,
    lineHeight: 34, // 28 × 1.2
    fontStyle: 'italic' as const,
  },
  /** Caption mono — uppercase metadata labels (SALDO DISPONIBLE, RECIENTES). */
  captionMono: {
    fontFamily: fontFamily.mono,
    fontSize: 11,
    fontWeight: fontWeight.medium,
    lineHeight: 14, // 11 × 1.3
    letterSpacing: 1.5,
    textTransform: 'uppercase' as const,
  },
  /** Number mono — prices, ETAs, distances. JetBrains Mono 16pt. */
  numberMono: {
    fontFamily: fontFamily.mono,
    fontSize: fontSize.base,
    fontWeight: fontWeight.medium,
    lineHeight: 19, // 16 × 1.2
  },
} as const;

// ── Screen title and section label (TG-104) ────────────────────
// One title and one section label for every screen of both apps, taken from
// the rider home: the title is the home's wordmark font (Bricolage Grotesque
// bold, tracking −0.5) at the size the old `h3` title had, and the section
// label is the home's «RECIENTES». Colour comes from cubanLight/cubanDark in
// the components (@tricigo/ui ScreenTitle and SectionLabel).
export const screenTitleText = {
  fontFamily: fontFamily.display,
  fontSize: 24,
  lineHeight: 30,
  letterSpacing: -0.5,
} as const;

export const sectionLabelText = {
  fontFamily: fontFamily.monoSemibold,
  fontSize: 10,
  lineHeight: 14,
  letterSpacing: 2,
  textTransform: 'uppercase' as const,
  marginBottom: 8,
} as const;
