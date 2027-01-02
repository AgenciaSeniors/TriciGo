import type { ReactNode } from 'react';
import { privatePageMetadata } from '@/lib/siteMetadata';

export const metadata = privatePageMetadata('Viajes recurrentes');

export default function ProfileRecurringRidesLayout({ children }: { children: ReactNode }) {
  return children;
}
