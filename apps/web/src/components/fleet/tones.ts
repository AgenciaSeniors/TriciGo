import type { BadgeTone } from '@/components/ui/Badge';

/** The badge of each variant of @tricigo/utils/fleet, which the app draws with its StatusBadge. */
export const TONES: Record<'success' | 'warning' | 'error' | 'info' | 'neutral', BadgeTone> = {
  success: 'green',
  warning: 'amber',
  error: 'red',
  info: 'orange',
  neutral: 'neutral',
};
