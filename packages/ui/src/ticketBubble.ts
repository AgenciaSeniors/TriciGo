export interface TicketBubbleColors {
  bubble: string;
  text: string;
  /** "Soporte", above the message. */
  label: string;
}

const COLORS: Record<'support' | 'other', Record<'light' | 'dark', TicketBubbleColors>> = {
  support: {
    light: { bubble: '#DBEAFE', text: '#171717', label: '#1E40AF' },
    dark: { bubble: '#1E3A5F', text: '#F4F0EA', label: '#93C5FD' },
  },
  other: {
    light: { bubble: '#F5F5F5', text: '#171717', label: '#525252' },
    dark: { bubble: '#18203A', text: '#F4F0EA', label: '#B7C4CF' },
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
