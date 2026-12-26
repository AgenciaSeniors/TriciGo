import { colors, cubanDark, cubanLight } from '@tricigo/theme/colors';

export interface TicketBubbleColors {
  bubble: string;
  text: string;
  /** "Soporte", above the message. */
  label: string;
}

const COLORS: Record<'support' | 'other', Record<'light' | 'dark', TicketBubbleColors>> = {
  support: {
    light: { bubble: colors.primary[100], text: cubanLight.ink.primary, label: colors.primary[900] },
    dark: { bubble: colors.primary[950], text: cubanDark.ink.primary, label: colors.primary[200] },
  },
  other: {
    light: { bubble: cubanLight.bg.elev2, text: cubanLight.ink.primary, label: cubanLight.ink.secondary },
    dark: { bubble: cubanDark.bg.elev2, text: cubanDark.ink.primary, label: cubanDark.ink.secondary },
  },
};

/**
 * The colors of a message someone else wrote in a support ticket, in both apps.
 * Bubble and text go together: with only the text following the theme, support's
 * answer could not be read in dark mode (TG-150).
 */
export function ticketBubbleColors(from: 'support' | 'other', isDark: boolean): TicketBubbleColors {
  return COLORS[from][isDark ? 'dark' : 'light'];
}
