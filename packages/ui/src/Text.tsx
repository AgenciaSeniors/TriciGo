import React, { useSyncExternalStore } from 'react';
import { Dimensions, PixelRatio, Platform, Text as RNText, StyleSheet, type TextProps as RNTextProps } from 'react-native';

export interface TextProps extends RNTextProps {
  variant?:
    | 'h1' | 'h2' | 'h3' | 'h4'
    | 'body' | 'bodySmall'
    | 'caption' | 'label'
    | 'stat' | 'metric' | 'badge'
    // Cuban Modern variants — see packages/theme/src/typography.ts §3
    | 'displayXl' | 'displayLg' | 'displayMd'
    | 'accentItalic'
    | 'captionMono' | 'numberMono';
  color?: 'primary' | 'secondary' | 'tertiary' | 'inverse' | 'accent' | 'error' | 'success' | 'muted';
}

const variantClasses = {
  h1: 'text-4xl font-extrabold',
  h2: 'text-3xl font-bold',
  h3: 'text-2xl font-bold',
  h4: 'text-xl font-semibold',
  body: 'text-base font-normal',
  bodySmall: 'text-sm font-normal',
  caption: 'text-xs font-medium',
  label: 'text-sm font-medium',
  stat: 'text-3xl font-extrabold',
  metric: 'text-2xl font-bold',
  badge: 'text-[11px] font-semibold',
  // Cuban Modern variants. font-display = Bricolage Grotesque,
  // font-editorial = Instrument Serif (italic via fontStyle),
  // font-mono = JetBrains Mono. Tracking matches the typography spec.
  displayXl: 'font-display text-[42px] font-bold leading-[1.05] tracking-tight',
  displayLg: 'font-display text-[28px] font-semibold leading-tight tracking-tight',
  displayMd: 'font-display text-[20px] font-semibold leading-tight',
  accentItalic: 'font-editorial italic text-[28px] font-normal leading-tight',
  captionMono: 'font-mono text-[11px] font-medium uppercase tracking-[1.5px] leading-[1.3]',
  numberMono: 'font-mono text-base font-medium leading-tight',
} as const;

// Line height (px) emitted by each variant's Tailwind classes above.
// `badge` uses an arbitrary text-[11px] size with no leading utility, so
// NativeWind sets no lineHeight for it — nothing can clip, no entry needed.
const variantLineHeight: Partial<Record<NonNullable<TextProps['variant']>, number>> = {
  h1: 40,
  h2: 36,
  h3: 32,
  h4: 28,
  body: 24,
  bodySmall: 20,
  caption: 16,
  label: 20,
  stat: 36,
  metric: 32,
  displayXl: 44,
  displayLg: 35,
  displayMd: 25,
  accentItalic: 35,
  captionMono: 14,
  numberMono: 20,
};

/** Cap of the person's font size setting, see maxFontSizeMultiplier below. */
const MAX_FONT_SCALE = 2.0;

const onSizeChange = (changed: () => void) => {
  const listener = Dimensions.addEventListener('change', changed);
  return () => listener.remove();
};
/**
 * The person's text size on an iPhone, where a text on screen has to be drawn from
 * scratch when it changes. React Native measures them again (SurfaceHandler), but only
 * in its own copy: the next render of the screen brought back the old boxes, with the
 * letters cut in half until the app was opened again (Mis viajes, 100 % to 194 %).
 */
const useIosTextSize = () => useSyncExternalStore(onSizeChange, () => (Platform.OS === 'ios' ? PixelRatio.getFontScale() : 1), () => 1);

const colorClasses = {
  primary: 'text-neutral-950 dark:text-neutral-50',
  secondary: 'text-neutral-600 dark:text-neutral-400',
  // Light: colors.text.tertiary, 4.8:1 or more on white, cream and the neutral
  // greys (neutral-400 was 2.2–2.5:1, TG-100). Dark: TG-101.
  tertiary: 'text-[#666666] dark:text-[#8a8a8a]',
  inverse: 'text-white',
  accent: 'text-primary-500',
  // The inks of the shared Input error, so a form shows one red: 8.3:1 on white,
  // and 4.5:1 or more on the dark surfaces and their error/20 tint (TG-100).
  // #EF4444 was 3.76:1 on white. A fixed surface (Screen bg="dark", a
  // bg-red-50 box) takes colors.error.onDark or .dark inline instead.
  // In dark the ink is #FCA5A5 (error-on-dark), not #FEE2E2, which read as
  // white (Eduardo, 23/12).
  error: 'text-error-dark dark:text-error-on-dark',
  // The same pair in green. A green class next to another `color` loses to it.
  success: 'text-success-dark dark:text-success-light',
  // As tertiary in the light theme: neutral-500 was 4.2:1 on a field (TG-100).
  muted: 'text-[#666666] dark:text-neutral-400',
} as const;

export function Text({
  variant = 'body',
  color = 'primary',
  className,
  style,
  children,
  ...props
}: TextProps & { className?: string }) {
  const textSize = useIosTextSize();
  // iOS clips glyphs taller than the line box (Android lets them overflow),
  // so an inline fontSize that outgrows the variant's Tailwind line-height —
  // e.g. style={{ fontSize: 28 }} over the default body's 24px box — renders
  // with the top of every glyph cut off on iPhone. Widen the box whenever an
  // inline fontSize (without an explicit lineHeight) wouldn't fit.
  const flat = StyleSheet.flatten(style);
  const variantLH = variantLineHeight[variant];
  let resolvedStyle = style;
  if (
    flat?.fontSize != null &&
    flat.lineHeight == null &&
    variantLH != null &&
    flat.fontSize * 1.2 > variantLH
  ) {
    resolvedStyle = [style, { lineHeight: Math.ceil(flat.fontSize * 1.25) }];
  }
  // TG-150: to shrink a text, iOS also asks for its height, and a fixed line
  // height does not shrink with the font. With the box rounded a fraction below
  // the line no size fits, and the amount came out at the smallest one, 4 points.
  // One more point of box and it always fits by height.
  if (Platform.OS === 'ios' && props.adjustsFontSizeToFit && props.numberOfLines === 1) {
    const lineHeight = StyleSheet.flatten(resolvedStyle)?.lineHeight ?? variantLH;
    if (lineHeight != null) {
      const scale = props.allowFontScaling === false
        ? 1
        : Math.min(PixelRatio.getFontScale(), props.maxFontSizeMultiplier ?? MAX_FONT_SCALE);
      resolvedStyle = [resolvedStyle, { minHeight: Math.ceil(lineHeight * scale) + 1 }];
    }
  }

  return (
    <RNText
      key={textSize}
      className={`
        ${variantClasses[variant]}
        ${colorClasses[color]}
        ${className ?? ''}
      `}
      style={resolvedStyle}
      // Bound extreme accessibility font scaling: Android allows multipliers
      // past 2× where fixed-height rows clip and layouts break wholesale.
      // 2.0 preserves full WCAG 1.4.4 (200%) text resize for body copy while
      // capping the runaway cases. Placed before the spread so a
      // caller-provided value still wins.
      maxFontSizeMultiplier={MAX_FONT_SCALE}
      {...props}
    >
      {children}
    </RNText>
  );
}
